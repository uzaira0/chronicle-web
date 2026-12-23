import { Download, Smartphone } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { isRtlLanguage, LanguageSwitcher, useTranslator } from '@/i18n';
import { ANDROID_PLAY_STORE_URL } from '@/lib/enrollment-preview';
import { getDefaultEnrollmentServerUrl } from '@/lib/participant-links';
import { anySignal, timeoutSignal } from '@/lib/request-timeout';
import { fetch } from '@/lib/retry-after';

const APK = '/download-app/chronicle.apk';

async function checkDownload(signal: AbortSignal) {
  if (window.location.protocol !== 'https:') return null;
  const response = await fetch(APK, {
    operation: 'apkMetadata',
    cache: 'no-store',
    credentials: 'omit',
    method: 'HEAD',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal,
  });
  const version = response.headers.get('X-Chronicle-Version');
  const hash = response.headers.get('X-Chronicle-SHA256');
  const build = response.headers.get('X-Chronicle-Android-Build');
  const bytes = Number(response.headers.get('Content-Length'));
  if (
    response.status !== 200 ||
    response.headers.get('Content-Type') !== 'application/vnd.android.package-archive' ||
    !version ||
    !hash ||
    !/^[a-f0-9]{64}$/.test(hash) ||
    !Number.isSafeInteger(bytes) ||
    bytes <= 0
  )
    return null;
  // Bundles from before this header still offer the file; the build line is then left out.
  return {
    build: build && /^[1-9][0-9]{0,8}$/.test(build) ? build : null,
    hash,
    size: (bytes / 1_000_000).toFixed(1),
    version,
  };
}

function phoneLink() {
  try {
    return `${getDefaultEnrollmentServerUrl()}/download-app`;
  } catch {
    // A private dashboard address may be unreachable from a participant's phone.
    return null;
  }
}

export function DownloadAppPage() {
  const { t, effectiveCode } = useTranslator();
  const [file, setFile] = useState<Awaited<ReturnType<typeof checkDownload>>>();
  const link = phoneLink();
  useEffect(() => {
    const controller = new AbortController();
    void checkDownload(anySignal([controller.signal, timeoutSignal()]))
      .catch(() => null)
      .then((result) => {
        if (!controller.signal.aborted) setFile(result);
      });
    return () => controller.abort();
  }, []);

  return (
    <main
      className="min-h-screen bg-background px-5 py-8 text-foreground sm:px-8"
      dir={isRtlLanguage(effectiveCode) ? 'rtl' : 'ltr'}
    >
      <div className="mx-auto max-w-3xl space-y-7">
        <header className="flex items-center justify-between gap-3 border-b border-border pb-5">
          <span className="flex items-center gap-2 font-semibold">
            <Smartphone className="size-5 text-primary" />
            Chronicle
          </span>
          <LanguageSwitcher />
        </header>
        <div className="flex items-start justify-between gap-8">
          <section className="min-w-0 space-y-4">
            <h1 className="text-balance text-3xl font-semibold sm:text-4xl">{t('download_app.title')}</h1>
            <p className="leading-6 text-muted-foreground">{t('download_app.requires')}</p>
            <div aria-live="polite" className="space-y-3">
              {file ? (
                <>
                  <p className="text-sm leading-6">{t('download_app.chrome_warning')}</p>
                  <Button asChild size="lg">
                    <a href={APK} download="chronicle.apk" rel="noreferrer">
                      <Download className="size-5" />
                      {t('download_app.download')}
                    </a>
                  </Button>
                  <p className="text-sm text-muted-foreground">{t('download_app.file', file)}</p>
                </>
              ) : (
                <p>{file === undefined ? t('common.loading') : t('download_app.unavailable')}</p>
              )}
            </div>
            <a
              className="inline-block text-sm font-medium text-primary underline hover:no-underline"
              href={ANDROID_PLAY_STORE_URL}
              rel="noreferrer"
              target="_blank"
            >
              {t('enrollment.get_on_play')}
            </a>
          </section>
          {link && (
            <aside className="hidden w-56 shrink-0 space-y-2 text-center md:block">
              <QRCodeSVG
                className="mx-auto rounded-lg"
                aria-label={t('download_app.scan')}
                role="img"
                size={172}
                marginSize={4}
                value={link}
              />
              <p className="text-sm font-semibold">{t('download_app.scan')}</p>
              <p className="break-all text-xs text-muted-foreground" dir="ltr">
                {link}
              </p>
            </aside>
          )}
        </div>
        {file && (
          <section className="space-y-4 rounded-xl border border-border bg-card p-5 sm:p-6">
            <h2 className="text-xl font-semibold">{t('download_app.steps')}</h2>
            <ol className="list-decimal space-y-2 ps-5 leading-6 marker:font-semibold marker:text-primary">
              <li>{t('download_app.open')}</li>
              <li>{t('download_app.allow')}</li>
              <li>{t('download_app.invite')}</li>
            </ol>
            <p className="text-sm leading-6 text-muted-foreground">{t('download_app.warning')}</p>
            <details className="border-t border-border pt-4 text-sm">
              <summary className="cursor-pointer font-medium">{t('download_app.hash')}</summary>
              {file.build && <p className="mt-2">{t('download_app.build', { build: file.build })}</p>}
              <code className="mt-2 block break-all" dir="ltr">
                {file.hash}
              </code>
            </details>
          </section>
        )}
      </div>
    </main>
  );
}
