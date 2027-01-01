import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();

// Behaviour of the pure Swift MIDI module is covered by the XCTest suite in
// ios/MidiCore (run in CI via `npm run test:swift`). These checks protect the
// Xcode/package wiring and privacy configuration that Node cannot execute.
describe('iPad native project configuration', () => {
  it('wires the Swift MIDI behaviour tests into npm and CI', () => {
    const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(packageJson.scripts['test:swift']).toBe('swift test --package-path ios/MidiCore');
    const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
    expect(ci).toContain('npm run test:swift');
    expect(ci).toContain('tests/nativePlugins.test.ts');

    const packageSwift = readFileSync(join(root, 'ios/MidiCore/Package.swift'), 'utf8');
    expect(packageSwift).toContain('name: "MidiCore"');
    expect(packageSwift).toContain('.testTarget(');
    for (const file of [
      'MidiUmpDecoderTests.swift',
      'MidiSessionGateTests.swift',
      'MidiInputRankingTests.swift',
      'MidiHostClockTests.swift',
    ]) {
      expect(existsSync(join(root, 'ios/MidiCore/Tests/MidiCoreTests', file))).toBe(true);
    }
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

  it('compiles both native plugins into the app target and registers them with Capacitor', () => {
    const bridge = readFileSync(join(root, 'ios/App/App/CapacitorView.swift'), 'utf8');
    expect(bridge).toContain('registerPluginInstance(TandemMidiPlugin())');
    expect(bridge).toContain('registerPluginInstance(TandemBackupPlugin())');

    const project = readFileSync(join(root, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
    expect(project).toContain('TandemMidiPlugin.swift in Sources');
    expect(project).toContain('TandemBackupPlugin.swift in Sources');
    for (const source of ['MidiUmpDecoder.swift', 'MidiSessionGate.swift', 'MidiInputRanking.swift']) {
      expect(project).toContain(`${source} in Sources`);
    }
  });
});
