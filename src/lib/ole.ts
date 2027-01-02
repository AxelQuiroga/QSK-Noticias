import { z } from "astro/zod";
import datosOle from "../data/ole.json";
import { canonicalizarUrlNoticia } from "./deportes-feed";

const URL_NOTICIA_OLE = /^https:\/\/(?:www\.)?ole\.com\.ar(?:[/:?#]|$)/i;
const URL_IMAGEN_OLE = /^https:\/\/(?:www\.)?ole\.com\.ar(?:[/:?#]|$)/i;
const FECHA_ISO =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const MAX_OLE_SLUG_LENGTH = 120;

const oleNewsSchema = z.object({
  id: z.string().trim().min(1, "id no puede estar vacío"),
  title: z.string().trim().min(1, "title no puede estar vacío"),
  description: z.string().trim().nullable().optional(),
  url: z
    .url({ error: "url debe ser una URL válida" })
    .refine(
      (value) => URL_NOTICIA_OLE.test(value),
      "url debe pertenecer a ole.com.ar",
    ),
  publishedAt: z
    .string()
    .nullable()
    .refine(
      (value) =>
        value === null ||
        (FECHA_ISO.test(value) && !Number.isNaN(Date.parse(value))),
      "publishedAt debe ser una fecha ISO válida o null",
    ),
  imageUrl: z
  .url({ error: 'imageUrl debe ser una URL válida' })
  .refine((value) => value.startsWith('https://'), 'imageUrl debe usar HTTPS')
  .refine((value) => URL_IMAGEN_OLE.test(value), 'imageUrl debe pertenecer a ole.com.ar')
  .nullable(),
  source: z.literal("Olé"),
});

export type OleNews = z.infer<typeof oleNewsSchema>;

const oleDatasetSchema = z
  .array(oleNewsSchema)
  .superRefine((items, context) => {
    const ids = new Set<string>();
    const urls = new Set<string>();

    items.forEach((item, index) => {
      if (ids.has(item.id)) {
        context.addIssue({
          code: "custom",
          path: [index, "id"],
          message: `id duplicado: ${item.id}`,
        });
      }
      ids.add(item.id);

      const urlKey = canonicalizarUrlNoticia(item.url);
      if (urls.has(urlKey)) {
        context.addIssue({
          code: "custom",
          path: [index, "url"],
          message: `URL de noticia duplicada: ${urlKey}`,
        });
      }
      urls.add(urlKey);
    });
  });

/**
 * Valida el contrato recibido por QSK. Los errores no se ocultan:
 * un dataset incompatible debe hacer fallar los tests/build y corregirse
 * en el productor, en lugar de publicar datos dudosos silenciosamente.
 */
export function validarNoticiasOle(data: unknown): OleNews[] {
  return oleDatasetSchema.parse(data);
}

/** Ordena una colección validada sin mutar el array original. */
export function ordenarNoticiasOle(noticias: readonly OleNews[]): OleNews[] {
  return [...noticias].sort((a, b) => {
    if (a.publishedAt === null && b.publishedAt !== null) return 1;
    if (a.publishedAt !== null && b.publishedAt === null) return -1;
    if (a.publishedAt && b.publishedAt && a.publishedAt !== b.publishedAt) {
      return Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
    }
    return a.id.localeCompare(b.id);
  });
}

/**
 * Comprueba que el truncamiento no haya producido rutas locales duplicadas.
 * Dos noticias con el mismo slug no pueden generar páginas estáticas distintas.
 */
export function validarSlugsOleUnicos(noticias: readonly OleNews[]): void {
  const idsPorSlug = new Map<string, string>();

  for (const noticia of noticias) {
    const slug = getOleSlug(noticia);
    const idExistente = idsPorSlug.get(slug);

    if (idExistente) {
      throw new Error(
        `Slug de noticia de Olé duplicado: "${slug}" (${idExistente} y ${noticia.id}).`,
      );
    }

    idsPorSlug.set(slug, noticia.id);
  }
}

/** Devuelve el dataset validado, ordenado de más reciente a más antiguo. */
export function getTodasNoticiasOle(): OleNews[] {
  const noticias = ordenarNoticiasOle(validarNoticiasOle(datosOle));
  validarSlugsOleUnicos(noticias);
  return noticias;
}

/** Devuelve las noticias validadas más recientes, limitadas para la UI. */
export function getNoticiasOle(limit = 10): OleNews[] {
  return getTodasNoticiasOle().slice(0, Math.max(0, Math.floor(limit)));
}

/**
 * Slug persistente para la página local de una noticia de Olé.
 * Se deriva del identificador legible que Olé publica en su URL, no del título,
 * para que cambios editoriales en el titular no cambien el enlace de QSK.
 */
function limitarLongitudSlug(slug: string): string {
  if (slug.length <= MAX_OLE_SLUG_LENGTH) return slug;

  // Prioriza el último separador entre palabras para no cortar una palabra.
  const limite = slug.lastIndexOf("-", MAX_OLE_SLUG_LENGTH);
  const slugCorto = slug.slice(0, limite > 0 ? limite : MAX_OLE_SLUG_LENGTH);

  return slugCorto.replace(/[-_]+$/g, "");
}

export function getOleSlug(noticia: OleNews): string {
  const fallback = noticia.id.toLowerCase().replace(/[^a-z0-9_-]+/g, "-");

  try {
    const segments = new URL(noticia.url).pathname.split("/").filter(Boolean);
    const lastSegment = segments
      .at(-1)
      ?.replace(/\.html?$/i, "")
      .toLowerCase();
    const slug = lastSegment
      ?.normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "");

    return limitarLongitudSlug(slug || fallback);
  } catch {
    return limitarLongitudSlug(fallback);
  }
}
