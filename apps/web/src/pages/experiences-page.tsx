import type { CatalogExperience } from '@vuoo/contracts';
import { Alert, AlertDescription, Badge } from '@vuoo/ui';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';

import { describeApiError } from '../api.js';
import { useAuth } from '../auth.js';
import {
  describeExperience,
  loadExperienceCatalogs,
  type ExperienceCatalogUi,
} from '../experience-catalogs.js';
import { useT, useUiLocale } from '../i18n.js';

// Experience menu (ADR-0006, ADR-0005): the first screen after sign-in. A card opens the experience page with
// its open rooms.

export function ExperiencesPage() {
  const { api, handleError } = useAuth();
  const { locale } = useUiLocale();
  const t = useT();
  const [experiences, setExperiences] = useState<CatalogExperience[] | null>(null);
  const [ui, setUi] = useState<Record<string, ExperienceCatalogUi>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api.listCatalogExperiences().then(
      async (list) => {
        const loaded = await loadExperienceCatalogs(list.map((experience) => experience.key));
        if (!active) return;
        setExperiences(list);
        setUi(loaded);
      },
      (caught: unknown) => {
        handleError(caught);
        if (active) setError(describeApiError(caught, t));
      },
    );
    return () => {
      active = false;
    };
  }, [api, handleError, t]);

  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold">{t('admin.experiences.title')}</h1>

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {experiences === null && !error && (
        <p role="status" className="text-muted-foreground">
          {t('common.status.loading')}
        </p>
      )}
      {experiences?.length === 0 && (
        <p className="text-muted-foreground">{t('admin.experiences.empty')}</p>
      )}

      {experiences && experiences.length > 0 && (
        <ul
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
          aria-label={t('admin.experiences.title')}
        >
          {experiences.map((experience) => {
            const card = describeExperience(experience, ui[experience.key], locale);
            return (
              <li key={experience.key}>
                <Link
                  to={`/experiences/${experience.key}`}
                  className="flex h-full gap-4 rounded-lg border border-border bg-card p-4 text-card-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {card.iconUrl ? (
                    <img src={card.iconUrl} alt="" className="size-14 shrink-0" />
                  ) : (
                    <div className="size-14 shrink-0 rounded-md bg-muted" aria-hidden />
                  )}
                  <div className="grid content-start gap-1">
                    <span className="flex items-center gap-2 font-semibold">
                      {card.title}
                      {experience.visibility === 'hidden' && (
                        <Badge variant="outline">{t('admin.experiences.hidden')}</Badge>
                      )}
                    </span>
                    {card.description && (
                      <span className="text-sm text-muted-foreground">{card.description}</span>
                    )}
                    <span className="text-xs text-muted-foreground">
                      {t('admin.experiences.players', {
                        min: experience.players.min,
                        max: experience.players.max,
                      })}
                    </span>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
