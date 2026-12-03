/**
 * A look's detail refs are close-up crops, and the prompt tells the image model to copy each
 * one exactly. A whole product photo given as a detail ref isn't a crop: labelled "a close-up"
 * it makes a detail look come out as the full outfit, and it is already sent as a product photo.
 */
export function cropsOnly<R extends { ref: string }>(details: R[], photos: { ref: string }[]): R[] {
  return details.filter((d) => !photos.some((p) => p.ref === d.ref));
}
