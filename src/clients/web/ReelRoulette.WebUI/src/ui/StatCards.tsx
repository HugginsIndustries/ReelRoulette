import type { StatsCard } from "../info/infoModel";

/**
 * Cards of numbers, each a value over its label, as the Info tab's Library and the Randomization tab's cycle card show
 * them, with `class` added to the grid, such as the Info tab's `shaded-rows`.
 */
export function StatCards({ cards, class: extraClass }: { cards: readonly StatsCard[]; class?: string }) {
  return (
    <div class={extraClass ? `stats-grid ${extraClass}` : "stats-grid"}>
      {cards.map((card) => (
        <div key={card.label} class="stat-card">
          <div class="value">{card.value}</div>
          <div class="label">{card.label}</div>
        </div>
      ))}
    </div>
  );
}

/** A message in place of the cards, such as why they couldn't load. */
export function StatCardsMessage({ text }: { text: string }) {
  return (
    <p class="filter-hint is-error">{text}</p>
  );
}
