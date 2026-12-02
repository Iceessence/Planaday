import { buildDayplanaServer, type BuildServerOptions } from '../../server/index';

export async function buildFixtureServer(options: BuildServerOptions) {
  let setupCode: string | undefined;
  const server = await buildDayplanaServer({ ...options, onSetupCode: code => { setupCode = code; } });
  await server.app.ready();
  return { ...server, setupCode };
}
