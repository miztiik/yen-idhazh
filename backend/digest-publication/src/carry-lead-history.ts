/** When did each of the day's stories first lead, and which ones have dropped out? */
import {
  DigestDaySchema,
} from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import type {
  DigestDay, DigestLead,
} from "../../../packages/common-contracts/src/schemas/digest-day.schema";

/**
 * The previous version of the same day is the only history read. A story keeps it when
 * its lead article changes, because both articles are matched through today's grouping.
 */
export function carryLeadHistory(day: DigestDay, previous: DigestDay | null): DigestDay {
  const storyOf = new Map(day.items.map(item => [item.item_id, item.same_story_as ?? item.item_id]));
  const before = previous === null ? [] : [...previous.leads, ...previous.earlier_leads]
    .filter(entry => storyOf.has(entry.item_id));
  const matching = (lead: DigestLead) => before.filter(entry => storyOf.get(entry.item_id) === storyOf.get(lead.item_id));

  const leads = day.leads.map(lead => {
    const known = matching(lead).map(entry => entry.first_led_at);
    // A story already leading before the time was recorded stays unknown rather than looking new.
    const firstLedAt = known.length === 0 ? day.generated_at
      : known.includes(null) ? null
      : known.map(String).sort()[0]!;
    return { ...lead, first_led_at: firstLedAt };
  });

  const listed = new Set(leads.map(lead => storyOf.get(lead.item_id)));
  const earlierLeads = before.filter(entry => {
    const story = storyOf.get(entry.item_id);
    if (listed.has(story)) return false;
    listed.add(story);
    return true;
  });

  return DigestDaySchema.parse({ ...day, leads, earlier_leads: earlierLeads });
}
