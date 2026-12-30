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
    // UMP decoding lives in the pure Swift module so it is unit-testable.
    expect(source).toContain('MidiUmpDecoder.decode(');
    expect(source).not.toContain('appendChannelVoice');
  });

  it('confines CoreMIDI teardown to its serial queue even from deinit', () => {
    const source = readFileSync(join(root, 'ios/App/App/TandemMidiPlugin.swift'), 'utf8');
    expect(source).toContain('queue.setSpecific(key: TandemMidiPlugin.queueKey, value: 1)');
    expect(source).toMatch(
      /deinit\s*\{[\s\S]*?DispatchQueue\.getSpecific\(key: TandemMidiPlugin\.queueKey\)[\s\S]*?queue\.sync\s*\{\s*stopClient\(\)\s*\}/,
    );
    expect(source).not.toMatch(/deinit\s*\{\s*stopClient\(\)\s*\}/);
  });

  it('keeps the pure Swift MIDI module free of platform frameworks and in the app target', () => {
    const decoder = readFileSync(
      join(root, 'ios/MidiCore/Sources/MidiCore/MidiUmpDecoder.swift'),
      'utf8',
    );
    const gate = readFileSync(
      join(root, 'ios/MidiCore/Sources/MidiCore/MidiSessionGate.swift'),
      'utf8',
    );
    const ranking = readFileSync(
      join(root, 'ios/MidiCore/Sources/MidiCore/MidiInputRanking.swift'),
      'utf8',
    );
    for (const source of [decoder, gate, ranking]) {
      expect(source).not.toMatch(/^\s*import\s+(CoreMIDI|UIKit|QuartzCore|Capacitor)\b/m);
    }

    const project = readFileSync(join(root, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
    expect(project).toContain('MidiUmpDecoder.swift in Sources');
    expect(project).toContain('MidiSessionGate.swift in Sources');
    expect(project).toContain('MidiInputRanking.swift in Sources');
  });

  it('keeps iOS marketing version aligned with package.json and ships the privacy manifest', () => {
    const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      version: string;
    };
    const project = readFileSync(join(root, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
    const versions = [...project.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map((match) => match[1]);
    expect(versions).toHaveLength(2);
    expect(new Set(versions)).toEqual(new Set([packageJson.version]));
    expect(project).toMatch(/CURRENT_PROJECT_VERSION = \d+;/);
    expect(project).toContain('PrivacyInfo.xcprivacy in Resources');

    const privacy = readFileSync(join(root, 'ios/App/App/PrivacyInfo.xcprivacy'), 'utf8');
    expect(privacy).toContain('<key>NSPrivacyTracking</key>');
    expect(privacy).toContain('<false/>');
    expect(privacy).toContain('NSPrivacyAccessedAPICategoryUserDefaults');
    expect(privacy).toContain('NSPrivacyAccessedAPICategoryFileTimestamp');
  });

  it('ships and registers the native backup share plugin', () => {
    const source = readFileSync(join(root, 'ios/App/App/TandemBackupPlugin.swift'), 'utf8');
    expect(source).toContain('CAPBridgedPlugin');
    expect(source).toContain('UIActivityViewController');
    expect(source).toContain('completionWithItemsHandler');
    expect(source).toContain('"completed": completed');

    // The temporary backup copy is removed after the share sheet finishes and
    // on every early-exit path (write failure, missing presenter).
    expect(source).toContain('FileManager.default.removeItem(at: directory)');
    expect(source.match(/\bcleanup\(\)/g)).toHaveLength(3);

    const bridge = readFileSync(join(root, 'ios/App/App/CapacitorView.swift'), 'utf8');
    expect(bridge).toContain('registerPluginInstance(TandemMidiPlugin())');
    expect(bridge).toContain('registerPluginInstance(TandemBackupPlugin())');

    const project = readFileSync(join(root, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
    expect(project).toContain('TandemMidiPlugin.swift in Sources');
    expect(project).toContain('TandemBackupPlugin.swift in Sources');
  });
});
