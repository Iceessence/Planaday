import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AuthorizedDevices, type DeviceSignIn } from '../src/components/Settings/AuthorizedDevices';

it('groups only matching installations, hides revoked entries, and confirms removal when supported', async () => {
  HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const current: DeviceSignIn = { tokenId: 'current', userId: 'owner', deviceId: 'desktop-a', label: 'Desktop',
    role: 'owner', createdAt: '2026-11-30T00:00:00Z' };
  const duplicate = { ...current, tokenId: 'older', createdAt: '2026-11-29T00:00:00Z' };
  const revoked = { ...current, tokenId: 'revoked', revokedAt: '2026-11-29T00:00:00Z' };
  const devices = [current, duplicate, revoked, { ...current, tokenId: 'other', deviceId: 'desktop-b' },
    { ...current, tokenId: 'member', userId: 'member', role: 'member' }];
  const onAction = vi.fn(async () => true);
  const render = (canRemove: boolean, canRename = false) => act(async () => {
    root.render(<AuthorizedDevices devices={devices} currentTokenId="current" canRemove={canRemove} canRename={canRename} busy={false} onAction={onAction} />);
  });
  const buttons = (label: string, within: ParentNode = container) => [...within.querySelectorAll('button')]
    .filter((button) => button.textContent === label);
  try {
    await render(false);
    expect(container.querySelectorAll('details')).toHaveLength(1);
    expect(container.querySelector('summary')?.textContent).toContain('2 sign-ins');
    expect(container.querySelector('summary')?.textContent).toContain('Includes this sign-in');
    expect(buttons('Remove from list')).toHaveLength(0);
    expect(buttons('Revoke')).toHaveLength(4);
    expect(container.textContent).toContain('Update the Planaday server');

    await render(true);
    const group = container.querySelector('details')!;
    group.open = true;
    expect(buttons('Remove from list', group)).toHaveLength(1);
    await act(async () => { buttons('Remove from list', group)[0].click(); });
    expect(container.querySelector('dialog[open]')?.textContent).toContain('revokes server access');
    await act(async () => { buttons('Cancel')[0].click(); });
    expect(onAction).not.toHaveBeenCalled();
    await act(async () => { buttons('Remove from list', group)[0].click(); });
    await act(async () => { buttons('Remove sign-in')[0].click(); });
    expect(onAction).toHaveBeenCalledExactlyOnceWith('remove', duplicate);
    await act(async () => { buttons('Show revoked (1)')[0].click(); });
    expect(container.querySelector('summary')?.textContent).toContain('3 sign-ins');
    expect(buttons('Remove from list', group)).toHaveLength(2);

    expect(buttons('Rename')).toHaveLength(0);
    await render(true, true);
    expect(buttons('Rename')).toHaveLength(3);
    await act(async () => { buttons('Rename')[0].click(); });
    const input = container.querySelector<HTMLInputElement>('dialog[open] input')!;
    expect(input.value).toBe('Desktop');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Office desktop');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { buttons('Save name')[0].click(); });
    expect(onAction).toHaveBeenLastCalledWith('rename', current, 'Office desktop');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
