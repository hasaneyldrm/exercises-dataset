import type { MetadataRoute } from 'next';
import { locales } from '@/i18n/config';
import { getExercises } from '@/lib/exercises/repository.server';
import { siteUrl } from '@/lib/seo';

// Canonical + hreflang pattern mirrors pageMetadata; the dataset is fixed, so
// every detail URL is known at build time.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (process.env.VERCEL_ENV === 'preview') return [];
  const root = siteUrl();
  const languages = (path: string) => ({
    languages: Object.fromEntries([
      ...locales.map(code => [code, `${root}/${code}${path}`]),
      ['x-default', `${root}/en${path}`],
    ]),
  });
  const exercises = await getExercises();
  return [
    ...locales.map(locale => ({ url: `${root}/${locale}/exercises`, alternates: languages('/exercises') })),
    ...exercises.flatMap(exercise =>
      locales.map(locale => ({
        url: `${root}/${locale}/exercises/${exercise.id}`,
        alternates: languages(`/exercises/${exercise.id}`),
      })),
    ),
  ];
}
