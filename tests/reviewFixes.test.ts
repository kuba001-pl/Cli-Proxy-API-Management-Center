import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { summarizeAuthFileQuota } from '@/features/authFiles/quotaSummary';
import { configDraftErrorMessage } from '@/features/config/configDraftError';
import { quotaOverviewWindows } from '@/features/quota/overview';
import { CodexCreditOverageDialog } from '@/features/quota/providers/codex/CodexCreditOverageDialog';
import { ResetCreditPicker } from '@/features/quota/providers/codex/ResetCreditPicker';
import { CopilotQuotaBody } from '@/features/quota/providers/copilot/CopilotQuotaBody';
import { QUOTA_CLASS_KEYS, bindQuotaClasses } from '@/features/quota/types';
import {
  getPayloadReplaceValidationError,
  InvalidPayloadReplaceRuleError,
  useVisualConfig,
} from '@/hooks/useVisualConfig';
import type { VisualConfigValues } from '@/types/visualConfig';
import {
  buildConfigPatch,
  ConfigDraftConflictError,
  hasConfigPatchChanges,
  rebaseConfigDraft,
} from '@/services/api/configPatch';
import { usePrivacyStore } from '@/stores/usePrivacyStore';
import { LANGUAGE_ORDER } from '@/utils/constants';
import en from '@/i18n/locales/en.json';

const quotaClasses = bindQuotaClasses(
  Object.fromEntries(QUOTA_CLASS_KEYS.map((key) => [key, key])) as Record<
    (typeof QUOTA_CLASS_KEYS)[number],
    string
  >
);

const createTestI18n = async () => {
  const instance = createInstance();
  await instance.init({
    lng: 'en',
    fallbackLng: false,
    interpolation: { escapeValue: false },
    resources: { en: { translation: en } },
  });
  return instance;
};

const serverPrivacySnapshot = usePrivacyStore.getInitialState() as { enabled: boolean };
const initialPrivacyEnabled = serverPrivacySnapshot.enabled;

afterEach(() => {
  serverPrivacySnapshot.enabled = initialPrivacyEnabled;
  usePrivacyStore.setState({ enabled: initialPrivacyEnabled });
});

describe('Gemini 4 Neon review regression checks', () => {
  test('summarizeAuthFileQuota handles cached Copilot quota without crashing', () => {
    const summary = summarizeAuthFileQuota({
      status: 'success',
      data: { remaining: 240, entitlement: 300, percentRemaining: 80 },
    });
    expect(summary).toEqual({
      plan: null,
      lowest: {
        remaining: 80,
        label: 'premium',
        labelKey: 'copilot_quota.premium',
        labelParams: undefined,
      },
    });
  });

  test('CopilotQuotaBody omits header plan slot and renders meter in details slot', async () => {
    const i18n = await createTestI18n();
    const quota = {
      status: 'success' as const,
      data: { remaining: 240, entitlement: 300, percentRemaining: 80 },
    };
    const planMarkup = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(CopilotQuotaBody, {
          quota,
          classes: quotaClasses,
          part: 'plan',
        })
      )
    );
    const detailsMarkup = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(CopilotQuotaBody, {
          quota,
          classes: quotaClasses,
          part: 'details',
        })
      )
    );
    expect(planMarkup).toBe('');
    expect(detailsMarkup).toContain('role="meter"');
    expect(detailsMarkup).toContain('240 / 300');
  });

  test('quotaOverviewWindows projects Copilot quota percentage', () => {
    const windows = quotaOverviewWindows('copilot', {
      status: 'success',
      data: { remaining: 150, entitlement: 300, percentRemaining: 50 },
    });
    expect(windows).toEqual([
      {
        id: 'premium',
        label: 'premium',
        labelKey: 'copilot_quota.premium',
        remaining: 50,
        resetAtMs: null,
        periodHours: null,
      },
    ]);
  });

  test('CodexCreditOverageDialog and ResetCreditPicker mask account labels in Privacy Mode', async () => {
    const i18n = await createTestI18n();
    serverPrivacySnapshot.enabled = true;
    usePrivacyStore.setState({ enabled: true });

    const pickerMarkup = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(ResetCreditPicker, {
          fileName: 'codex-secret@example.com.json',
          options: [{ id: 'credit-1', index: 0, expiresAt: '2027-01-01T00:00:00Z' }],
          defaultId: 'credit-1',
          onSelect: () => {},
          t: i18n.t,
        })
      )
    );
    expect(pickerMarkup).not.toContain('codex-secret@example.com');

    const dialogMarkup = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(CodexCreditOverageDialog, {
          open: true,
          context: {
            key: 'k',
            accountId: 'acc',
            accountLabel: 'codex-secret@example.com',
            creditBalance: '10',
            creditsUnlimited: false,
            cacheGeneration: 1,
            connectionRevision: 1,
          },
          entry: undefined,
          sharedCredentialCount: 1,
          selection: true,
          pendingTarget: null,
          feedback: { tone: 'error', message: 'Failed for codex-secret@example.com' },
          onSelect: () => {},
          onSave: () => {},
          onClose: () => {},
        })
      )
    );
    expect(dialogMarkup).not.toContain('codex-secret@example.com');
  });

  test('CredentialRecoveryDialog and useCodexCreditOverage wire Privacy Mode', () => {
    const recovery = readFileSync(
      new URL('../src/features/authFiles/components/CredentialRecoveryDialog.tsx', import.meta.url),
      'utf8'
    );
    expect(recovery).toContain('usePrivacyStore');
    expect(recovery).toContain('authFileDisplayIdentity(file, privacy)');
    expect(recovery).toContain('type={privacy ? \'password\' : \'text\'}');
    expect(recovery).toContain('privacyText(privacy, url)');
    expect(recovery).toContain('privacyText(privacy, error, privacyIdentities)');
    expect(recovery).toContain('privacyText(privacy, feedback.text, privacyIdentities)');

    const overageHook = readFileSync(
      new URL('../src/features/quota/providers/codex/useCodexCreditOverage.ts', import.meta.url),
      'utf8'
    );
    expect(overageHook).toContain('quotaNotificationPrivacy(file)');
  });

  test('buildConfigPatch and rebaseConfigDraft handle deleting/renaming unsafe map keys', () => {
    const before = [
      'oauth:',
      '  providers:',
      '    antigravity:',
      '      sensitive-words-replace:',
      '        "https://example.com/a/b": "safe-url"',
      '        "line1\\nline2": "safe-multiline"',
      '        "..": "dotdot"',
      '        keep-me: "still-here"',
      '',
    ].join('\n');
    const afterRename = [
      'oauth:',
      '  providers:',
      '    antigravity:',
      '      sensitive-words-replace:',
      '        keep-me: "still-here"',
      '        renamed: "safe-url"',
      '',
    ].join('\n');

    const renamePlan = buildConfigPatch(before, afterRename);
    expect(hasConfigPatchChanges(renamePlan)).toBe(true);
    expect(renamePlan.deletions).toEqual([]);
    expect(renamePlan.replaceMaps).toEqual([
      {
        path: ['oauth', 'providers', 'antigravity', 'sensitive-words-replace'],
        value: { 'keep-me': 'still-here', renamed: 'safe-url' },
      },
    ]);
    const rebased = rebaseConfigDraft(before, afterRename, before);
    expect(rebased).toContain('renamed: safe-url');
    expect(rebased).not.toContain('https://example.com/a/b');

    const afterDeleteSection = [
      'oauth:',
      '  providers:',
      '    antigravity:',
      '      sensitive-words:',
      '        - keep-sibling',
      '',
    ].join('\n');
    const deleteSectionPlan = buildConfigPatch(before, afterDeleteSection);
    expect(deleteSectionPlan.deletions).toEqual([
      ['oauth', 'providers', 'antigravity', 'sensitive-words-replace'],
    ]);

    const afterDeleteAll = 'oauth:\n  providers:\n    antigravity: {}\n';
    const deleteAllPlan = buildConfigPatch(before, afterDeleteAll);
    expect(deleteAllPlan.emptyMaps).toEqual([['oauth', 'providers', 'antigravity']]);
  });

  test('useVisualConfig accepts null sequences in payload.replace', () => {
    const readVisualValues = (source: string): VisualConfigValues => {
      let captured!: VisualConfigValues;
      function Harness() {
        const vc = useVisualConfig();
        const [loaded, setLoaded] = useState(false);
        if (!loaded) {
          vc.loadVisualValuesFromYaml(source);
          setLoaded(true);
          return null;
        }
        captured = vc.visualValues;
        return null;
      }
      renderToStaticMarkup(createElement(Harness));
      return captured;
    };

    const nullReplace = 'requests:\n  payload:\n    replace: null\n';
    expect(readVisualValues(nullReplace).payloadReplaceRules).toEqual([]);

    const nullTargetLists = [
      'requests:',
      '  payload:',
      '    replace:',
      '      - models:',
      '          - name: "gpt-*"',
      '        target:',
      '          role: user',
      '          all: true',
      '          positions: null',
      '          paths: null',
      '        replacements:',
      '          - "secret": "redacted"',
      '',
    ].join('\n');
    const [rule] = readVisualValues(nullTargetLists).payloadReplaceRules;
    expect(rule).toBeDefined();
    expect(rule.invalid).toBeUndefined();
    expect(getPayloadReplaceValidationError(rule)).toBeUndefined();
  });

  test('configDraftErrorMessage translates sensitive_word_comments and InvalidPayloadReplaceRuleError in all locales', async () => {
    for (const locale of LANGUAGE_ORDER) {
      const messages = await Bun.file(`src/i18n/locales/${locale}.json`).json();
      const instance = createInstance();
      await instance.init({
        lng: locale,
        fallbackLng: false,
        interpolation: { escapeValue: false },
        resources: { [locale]: { translation: messages } },
      });

      const commentMsg = configDraftErrorMessage(
        instance.t,
        new ConfigDraftConflictError(
          ['oauth', 'providers', 'antigravity', 'sensitive-words'],
          'sensitive_word_comments'
        )
      );
      expect(commentMsg).not.toContain('config_management.sensitive_word_comments');
      expect(commentMsg).toContain('oauth.providers.antigravity.sensitive-words');

      const replaceMsg = configDraftErrorMessage(
        instance.t,
        new InvalidPayloadReplaceRuleError('payload_replace_invalid_models')
      );
      expect(replaceMsg).not.toContain('config_management.visual.validation.');
      expect(replaceMsg.trim().length).toBeGreaterThan(0);
    }
  });
});
