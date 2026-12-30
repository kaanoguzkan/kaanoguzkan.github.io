import { useTranslation, Trans } from 'react-i18next';

function Hero() {
  const { t } = useTranslation();

  return (
    <header id="hero" className="hero shell">
      <h1 className="sr-only">{t('hero.name')}</h1>
      <div className="mono hero-index">{t('hero.indexLabel', { year: __BUILD_DATE__.slice(0, 4) })}</div>
      <p className="hero-meta-text">
        <Trans
          i18nKey="hero.metaText"
          components={{ strong: <strong /> }}
        />
      </p>
    </header>
  );
}

export default Hero;
