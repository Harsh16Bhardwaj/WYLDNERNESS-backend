import { getAllProducts } from '../catalogue/catalogue.repository.js';
import { z } from 'zod';

const products = getAllProducts();

// Saved interests use catalogue identifiers, rather than arbitrary labels.
const allowed = (field: 'activities' | 'seasons' | 'conditions' | 'tripDuration') => [
  ...new Set(products.flatMap((product) => product.personalization[field])),
];

const choices = (values: string[]) =>
  z
    .array(z.enum(values, 'Choose a supported catalogue value.'))
    .max(values.length)
    .transform((value) => [...new Set(value)]);

export const preferencesSchema = z
  .object({
    activities: choices(allowed('activities')),
    seasons: choices(allowed('seasons')),
    conditions: choices(allowed('conditions')),
    tripDuration: choices(allowed('tripDuration')),
    collectionGroups: choices([
      ...new Set(products.map((product) => product.collectionGroup)),
    ]),
    experienceLevel: z.enum(['beginner', 'occasional', 'regular', 'experienced']).nullable(),
  })
  .strict();
