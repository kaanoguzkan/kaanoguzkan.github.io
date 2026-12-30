import { useTranslation } from 'react-i18next';

function Footer() {
  const { t, i18n } = useTranslation();

  const built = new Date(__BUILD_DATE__);
  const lastUpdated = built.toLocaleDateString(i18n.language || 'en', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

  return (
    <footer className="site-footer shell">
      <div className="footer-colophon">
        <strong>{t('footer.copyright', { year: built.getUTCFullYear() })}</strong>
        <br />
        {t('footer.lastUpdated')} · {lastUpdated}
      </div>
    </footer>
  );
}

export default Footer;
