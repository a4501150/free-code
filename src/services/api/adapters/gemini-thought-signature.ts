/**
 * Documented bypass sentinel (Google), sent as the Base64 wire form of
 * "skip_thought_signature_validator". Applied to the first functionCall of a
 * synthetic model turn whose signature was not minted by a prior Gemini
 * response; real signatures replay through providerState.
 */
export const SKIP_THOUGHT_SIGNATURE_VALIDATOR =
  'c2tpcF90aG91Z2h0X3NpZ25hdHVyZV92YWxpZGF0b3I='
