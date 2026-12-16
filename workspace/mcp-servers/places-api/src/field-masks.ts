/** Text Search Enterprise — 含 places.websiteUri，供 R3 直接拿官网；禁止加电话、评分、营业时间或评论。 */
export const TEXT_SEARCH_FIELD_MASK =
  "places.id,places.displayName,places.formattedAddress,places.types,places.businessStatus,places.websiteUri";

/** Place Details Enterprise */
export const PLACE_DETAILS_FIELD_MASK =
  "id,displayName,websiteUri,formattedAddress,types";
