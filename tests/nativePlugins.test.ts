import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();

describe('iPad native plugins', () => {
  it('walks the original CoreMIDI event list when several packets arrive together', () => {
    const source = readFileSync(join(root, 'ios/App/App/TandemMidiPlugin.swift'), 'utf8');
    expect(source).toContain('for packetPointer in eventList.unsafeSequence()');
    // Do not advance the list via a copied first packet.
    expect(source).not.toMatch(/MIDIEventPacketNext\s*\(/);
  });

  it('ships and registers the native backup share plugin', () => {
    const source = readFileSync(join(root, 'ios/App/App/TandemBackupPlugin.swift'), 'utf8');
    expect(source).toContain('CAPBridgedPlugin');
    expect(source).toContain('UIActivityViewController');
    expect(source).toContain('completionWithItemsHandler');
    expect(source).toContain('"completed": completed');

    const bridge = readFileSync(join(root, 'ios/App/App/CapacitorView.swift'), 'utf8');
    expect(bridge).toContain('registerPluginInstance(TandemMidiPlugin())');
    expect(bridge).toContain('registerPluginInstance(TandemBackupPlugin())');

    const project = readFileSync(join(root, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
    expect(project).toContain('TandemMidiPlugin.swift in Sources');
    expect(project).toContain('TandemBackupPlugin.swift in Sources');
  });
});
