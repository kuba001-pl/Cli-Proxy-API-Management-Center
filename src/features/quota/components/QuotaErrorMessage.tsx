import { useTranslation } from 'react-i18next';
import { googleAccountsUrl } from '@/services/api/antigravityValidation';
import { resolveQuotaErrorMessage } from '@/utils/quota';
import type { QuotaCardState } from '../providers';

export function QuotaErrorMessage({
  quota,
  i18nPrefix,
  formatMessage,
}: {
  quota: QuotaCardState;
  i18nPrefix: string;
  formatMessage?: (message: string) => string;
}) {
  const { t } = useTranslation();
  const fallback = quota.error || t('common.unknown_error');
  const rawMessage = quota.validation
    ? fallback
    : resolveQuotaErrorMessage(t, quota.errorStatus, fallback);
  const message = formatMessage ? formatMessage(rawMessage) : rawMessage;
  const href = googleAccountsUrl(quota.validation?.url);
  return (
    <>
      {t(`${i18nPrefix}.load_failed`, { message })}
      {href && (
        <>
          {' '}
          <a
            style={{ textDecoration: 'underline' }}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('quota_management.open_verification_link')}
          </a>
        </>
      )}
    </>
  );
}
