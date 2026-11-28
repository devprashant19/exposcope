import { describe, expect, it } from 'vitest';
import {
  buildFlagUpdateArgs,
  buildFlagUpdateUndoCommand,
  formatFlagUpdateCommand,
} from '../src/flagsmith/cli.js';

describe('FlagsmithCli flag update helpers', () => {
  it('builds CLI args for enable, disable, value, weights, segment, identifier, and --yes', () => {
    const args = buildFlagUpdateArgs(
      'free_shipping_banner',
      {
        disable: true,
        value: 'control',
        weights: { banner: 0, control: 100 },
        segment: 12,
        identifier: 'xs-1',
        yes: true,
      },
      'env-secret-key',
    );
    expect(args).toEqual([
      'flag',
      'update',
      'free_shipping_banner',
      '-e',
      'env-secret-key',
      '--disable',
      '--value',
      'control',
      '--weight',
      'banner=0',
      '--weight',
      'control=100',
      '--segment',
      '12',
      '--identifier',
      'xs-1',
      '--yes',
    ]);
  });

  it('formats commands without embedding the raw environment key', () => {
    const cmd = formatFlagUpdateCommand('free_shipping_banner', {
      disable: true,
      environmentKey: 'raw-secret-123',
      yes: true,
    });
    expect(cmd).toBe(
      'flagsmith flag update free_shipping_banner -e "$FLAGSMITH_ENVIRONMENT_KEY" --disable --yes',
    );
    expect(cmd).not.toContain('raw-secret-123');
  });

  it('builds exact undo commands from previous state snapshots and fallback defaults', () => {
    const undoFromSnapshot = buildFlagUpdateUndoCommand(
      'free_shipping_banner',
      { disable: true, weights: { banner: 100 } },
      { enabled: true, value: 'control', variants: [{ key: 'banner', weight: 50 }] },
    );
    expect(undoFromSnapshot).toBe(
      'flagsmith flag update free_shipping_banner -e "$FLAGSMITH_ENVIRONMENT_KEY" --enable --weight banner=50 --yes',
    );

    const undoValueFromSnapshot = buildFlagUpdateUndoCommand(
      'checkout_cta_copy',
      { value: 'urgent' },
      { enabled: true, value: 'control' },
    );
    expect(undoValueFromSnapshot).toBe(
      'flagsmith flag update checkout_cta_copy -e "$FLAGSMITH_ENVIRONMENT_KEY" --value control --yes',
    );

    const undoFallback = buildFlagUpdateUndoCommand('free_shipping_banner', { enable: true });
    expect(undoFallback).toBe(
      'flagsmith flag update free_shipping_banner -e "$FLAGSMITH_ENVIRONMENT_KEY" --disable --yes',
    );
  });
});
