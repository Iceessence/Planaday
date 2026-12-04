package com.dayplana.planner;

import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.ParserException;
import androidx.media3.common.util.ParsableByteArray;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.extractor.Extractor;
import androidx.media3.extractor.ExtractorInput;
import androidx.media3.extractor.ExtractorOutput;
import androidx.media3.extractor.PositionHolder;
import androidx.media3.extractor.SeekMap;
import androidx.media3.extractor.SeekPoint;
import androidx.media3.extractor.TrackOutput;

import java.io.IOException;

/** Extracts AIFF and the PCM variants of AIFF-C without changing the sample rate or channel count. */
@UnstableApi
final class PlanadayAiffExtractor implements Extractor {
    private static final int FORM = 0x464f524d;
    private static final int AIFF = 0x41494646;
    private static final int AIFC = 0x41494643;
    private static final int COMM = 0x434f4d4d;
    private static final int SSND = 0x53534e44;
    private static final int NONE = 0x4e4f4e45;
    private static final int TWOS = 0x74776f73;
    private static final int SOWT = 0x736f7774;
    private static final int FL32 = 0x666c3332;
    private static final int FL32_UPPER = 0x464c3332;

    private final ParsableByteArray header = new ParsableByteArray(22);
    private final ParsableByteArray samples = new ParsableByteArray(32 * 1024);
    private ExtractorOutput output;
    private TrackOutput track;
    private long formEnd;
    private boolean compressedForm;
    private int bytesPerSample;
    private int frameSize;
    private int sampleRate;
    private int channelCount;
    private long frameCount;
    private boolean littleEndian;
    private int encoding;
    private long dataStart = -1;
    private long dataLimit;
    private long audioEnd = -1;

    @Override
    public boolean sniff(ExtractorInput input) throws IOException {
        header.setPosition(0);
        if (!input.peekFully(header.getData(), 0, 12, true)) return false;
        int form = header.readInt();
        long size = header.readUnsignedInt();
        int type = header.readInt();
        return form == FORM && size >= 4 && (type == AIFF || type == AIFC);
    }

    @Override
    public void init(ExtractorOutput extractorOutput) {
        output = extractorOutput;
        track = output.track(0, C.TRACK_TYPE_AUDIO);
        output.endTracks();
    }

    @Override
    public int read(ExtractorInput input, PositionHolder seek) throws IOException {
        if (audioEnd >= 0) {
            if (input.getPosition() < dataStart) return seekTo(seek, dataStart);
            return readSamples(input);
        }
        if (formEnd == 0) {
            readHeader(input, 12);
            if (header.readInt() != FORM) throw malformed("Missing AIFF FORM header");
            formEnd = header.readUnsignedInt() + 8;
            int type = header.readInt();
            if (formEnd < 12 || (type != AIFF && type != AIFC)) throw malformed("Invalid AIFF form");
            compressedForm = type == AIFC;
        }
        if (input.getPosition() + 8 > formEnd) throw malformed("Missing AIFF audio or format chunk");
        readHeader(input, 8);
        int type = header.readInt();
        long size = header.readUnsignedInt();
        long nextChunk = input.getPosition() + size + (size & 1);
        if (nextChunk > formEnd || input.getPosition() + size > formEnd) throw malformed("Invalid AIFF chunk size");
        if (type == COMM && frameSize == 0) {
            readFormat(input, size);
        } else if (type == SSND && dataStart < 0) {
            if (size < 8) throw malformed("Invalid AIFF sound data header");
            readHeader(input, 8);
            long offset = header.readUnsignedInt();
            header.skipBytes(4);
            if (offset > size - 8) throw malformed("Invalid AIFF sound data offset");
            dataStart = input.getPosition() + offset;
            dataLimit = input.getPosition() + size - 8;
        }
        if (frameSize > 0 && dataStart >= 0) {
            audioEnd = dataStart + frameCount * frameSize;
            if (audioEnd > dataLimit) throw malformed("Truncated AIFF sound data");
            publishFormat();
            if (input.getPosition() == dataStart) return RESULT_CONTINUE;
            return seekTo(seek, dataStart);
        }
        long skip = nextChunk - input.getPosition();
        if (skip > 64 * 1024) return seekTo(seek, nextChunk);
        input.skipFully((int) skip);
        return RESULT_CONTINUE;
    }

    private void readHeader(ExtractorInput input, int count) throws IOException {
        input.readFully(header.getData(), 0, count);
        header.setPosition(0);
    }

    private void readFormat(ExtractorInput input, long size) throws IOException {
        int bytes = compressedForm ? 22 : 18;
        if (size < bytes) throw malformed("Invalid AIFF format chunk");
        readHeader(input, bytes);
        channelCount = header.readUnsignedShort();
        frameCount = header.readUnsignedInt();
        int depth = header.readUnsignedShort();
        int exponent = header.readUnsignedShort();
        long high = header.readUnsignedInt();
        long low = header.readUnsignedInt();
        int shift = exponent - 16383;
        double rate = Math.scalb((double) high, shift - 31) + Math.scalb((double) low, shift - 63);
        if (exponent >= 0x7fff || rate < 1 || rate > 768000 || rate != Math.rint(rate)
                || channelCount < 1 || channelCount > 32) throw malformed("Invalid AIFF sample rate or channels");
        sampleRate = (int) rate;
        int compression = compressedForm ? header.readInt() : NONE;
        littleEndian = compression == SOWT;
        boolean floatingPoint = compression == FL32 || compression == FL32_UPPER;
        if (compression != NONE && compression != TWOS && compression != SOWT && !floatingPoint) {
            throw ParserException.createForUnsupportedContainerFeature("Unsupported AIFF-C compression");
        }
        switch (depth) {
            case 8: encoding = C.ENCODING_PCM_8BIT; break;
            case 16: encoding = C.ENCODING_PCM_16BIT; break;
            case 24: encoding = C.ENCODING_PCM_24BIT; break;
            case 32: encoding = floatingPoint ? C.ENCODING_PCM_FLOAT : C.ENCODING_PCM_32BIT; break;
            default: throw ParserException.createForUnsupportedContainerFeature("Unsupported AIFF PCM bit depth");
        }
        if (floatingPoint && depth != 32) throw malformed("Invalid AIFF-C floating-point format");
        bytesPerSample = depth / 8;
        frameSize = bytesPerSample * channelCount;
    }

    private void publishFormat() {
        track.format(new Format.Builder()
                .setContainerMimeType("audio/aiff")
                .setSampleMimeType(MimeTypes.AUDIO_RAW)
                .setSampleRate(sampleRate)
                .setChannelCount(channelCount)
                .setPcmEncoding(encoding)
                .setAverageBitrate(frameSize * sampleRate * 8)
                .build());
        output.seekMap(new SeekMap() {
            @Override public boolean isSeekable() { return true; }
            @Override public long getDurationUs() { return timeUs(frameCount); }
            @Override public SeekPoints getSeekPoints(long timeUs) {
                long boundedTime = Math.max(0, Math.min(timeUs, getDurationUs()));
                long frame = Math.min(Math.max(0, frameCount - 1), boundedTime * sampleRate / 1_000_000);
                SeekPoint point = new SeekPoint(timeUs(frame), dataStart + frame * frameSize);
                if (point.timeUs >= timeUs || frame + 1 >= frameCount) return new SeekPoints(point);
                return new SeekPoints(point, new SeekPoint(timeUs(frame + 1), point.position + frameSize));
            }
        });
    }

    private int readSamples(ExtractorInput input) throws IOException {
        long position = input.getPosition();
        if (position >= audioEnd) return RESULT_END_OF_INPUT;
        byte[] bytes = samples.getData();
        int length = (int) Math.min(audioEnd - position, bytes.length - bytes.length % frameSize);
        input.readFully(bytes, 0, length);
        if (bytesPerSample == 1) {
            // AIFF PCM8 is signed, while Media3 expects unsigned PCM8.
            for (int i = 0; i < length; i++) bytes[i] ^= (byte) 0x80;
        } else if (!littleEndian) {
            for (int i = 0; i < length; i += bytesPerSample) {
                for (int left = i, right = i + bytesPerSample - 1; left < right; left++, right--) {
                    byte sample = bytes[left];
                    bytes[left] = bytes[right];
                    bytes[right] = sample;
                }
            }
        }
        samples.setPosition(0);
        track.sampleData(samples, length);
        track.sampleMetadata(timeUs((position - dataStart) / frameSize), C.BUFFER_FLAG_KEY_FRAME, length, 0, null);
        return RESULT_CONTINUE;
    }

    private long timeUs(long frame) { return frame * 1_000_000 / sampleRate; }
    private static int seekTo(PositionHolder seek, long position) { seek.position = position; return RESULT_SEEK; }
    private static ParserException malformed(String message) { return ParserException.createForMalformedContainer(message, null); }
    @Override public void seek(long position, long timeUs) { /* The input position is the PCM cursor. */ }
    @Override public void release() { /* No external resources. */ }
}
