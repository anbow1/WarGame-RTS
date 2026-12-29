/** True for rockets and missiles that leave a long white trail. */
export function isRocketRound(round: { guided: boolean; label: string }): boolean {
  return round.guided || round.label.startsWith('PG') || /MLRS|Homar|9M544|Carl-Gustaf|Hydra|S-8/i.test(round.label);
}
