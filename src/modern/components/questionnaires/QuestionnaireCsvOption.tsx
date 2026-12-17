import { useTranslator } from '@/i18n';

type Props = { version: 2 | undefined; onChange: (version: 2 | undefined) => void };

export function QuestionnaireCsvOption({ version, onChange }: Props) {
  const { t } = useTranslator();
  return (
    <label className="flex items-center gap-3 text-sm text-foreground">
      <input
        checked={version === 2}
        className="h-4 w-4 shrink-0 rounded border-border text-primary"
        onChange={(event) => onChange(event.currentTarget.checked ? 2 : undefined)}
        type="checkbox"
      />
      <span>{t('questionnaires.csv_v2')}</span>
    </label>
  );
}
