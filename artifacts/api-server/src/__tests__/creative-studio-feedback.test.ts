import { describe, expect, it } from "vitest";
import { formatReviewChatSummary, normalizeStructuredReview } from "../lib/creative-studio-feedback";

describe("Creative Studio structured review feedback", () => {
  it("allows Approve Creative without requiring checklist items", () => {
    const res = normalizeStructuredReview({
      rawReview: { reviewAction: "approved", comment: "Looks great!" },
      decision: "approved",
      feedbackText: "",
      phase: "final",
      revision: 3,
      uid: "client-1",
      reviewerName: "Asha",
      now: 1700000000000,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.round.reviewAction).toBe("approved");
    expect(res.round.items).toHaveLength(0);
    expect(res.summaryText).toContain("Approved Creative");
    expect(res.summaryText).toContain("Looks great!");
  });

  it("validates Approve with Minor Changes and captures re-review authorization", () => {
    const missing = normalizeStructuredReview({
      rawReview: { reviewAction: "approved_with_minor_changes", items: [], comment: "" },
      decision: "approved_with_minor_changes",
      feedbackText: "",
      phase: "final",
      revision: 2,
      uid: "client-1",
      reviewerName: "Asha",
      now: 1700000000000,
    });
    expect(missing.ok).toBe(false);

    const valid = normalizeStructuredReview({
      rawReview: {
        reviewAction: "approved_with_minor_changes",
        requiresReReview: false,
        items: [{
          categoryId: "copy_messaging",
          categoryLabel: "Copy & Messaging",
          optionId: "copy_spelling",
          optionLabel: "Spelling or grammatical error",
          priority: "mandatory",
          instructions: "Fix typo in line 2",
        }],
        elementsToRetain: ["Colour palette", "Overall creative concept"],
      },
      decision: "approved_with_minor_changes",
      feedbackText: "",
      phase: "final",
      revision: 2,
      uid: "client-1",
      reviewerName: "Asha",
      now: 1700000000000,
    });
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    expect(valid.round.requiresReReview).toBe(false);
    expect(valid.round.items[0].resolutionStatus).toBe("open");
    expect(valid.summaryText).toContain("Authorised to proceed after implementing minor changes.");
    expect(valid.summaryText).toContain("Elements to Retain: Colour palette, Overall creative concept");
  });

  it("requires instructions when Other is selected or when Request Creative Rework is chosen", () => {
    const otherNoText = normalizeStructuredReview({
      rawReview: {
        reviewAction: "changes_requested",
        items: [{
          categoryId: "visual_design",
          categoryLabel: "Visual Design & Layout",
          optionId: "visual_other",
          optionLabel: "Other",
          priority: "mandatory",
          instructions: "",
        }],
      },
      decision: "changes_requested",
      feedbackText: "",
      phase: "reference",
      revision: 1,
      uid: "client-1",
      reviewerName: "Asha",
      now: 1700000000000,
    });
    expect(otherNoText.ok).toBe(false);

    const reworkEmpty = normalizeStructuredReview({
      rawReview: { reviewAction: "rework_requested", comment: "", items: [] },
      decision: "rework_requested",
      feedbackText: "",
      phase: "reference",
      revision: 1,
      uid: "client-1",
      reviewerName: "Asha",
      now: 1700000000000,
    });
    expect(reworkEmpty.ok).toBe(false);
  });

  it("formats grouped Mandatory Changes, Suggestions, Questions, and Retain summary", () => {
    const text = formatReviewChatSummary({
      id: "r1",
      phase: "final",
      revision: 4,
      reviewAction: "changes_requested",
      requiresReReview: true,
      comment: "Please update before Friday.",
      elementsToRetain: ["Typography"],
      submittedBy: "u1",
      submittedByName: "Asha",
      submittedAt: 1700000000000,
      items: [
        {
          id: "i1",
          categoryId: "visual_design",
          categoryLabel: "Visual Design & Layout",
          optionId: "visual_premium",
          optionLabel: "Make the design more premium",
          followUps: ["Typography", "Colour palette"],
          instructions: "Use darker slate background",
          replacementCopy: "",
          priority: "mandatory",
          assetId: null,
          resolutionStatus: "open",
          implementationNote: "",
          assigneeUid: null,
          updatedAt: 1700000000000,
          updatedBy: null,
        },
        {
          id: "i2",
          categoryId: "cta",
          categoryLabel: "Call to Action",
          optionId: "cta_wording",
          optionLabel: "Change CTA wording",
          followUps: [],
          instructions: "",
          replacementCopy: "Book a free demo",
          priority: "suggestion",
          assetId: null,
          resolutionStatus: "open",
          implementationNote: "",
          assigneeUid: null,
          updatedAt: 1700000000000,
          updatedBy: null,
        },
      ],
    });
    expect(text).toContain("Mandatory Changes:");
    expect(text).toContain("Focus: Typography, Colour palette");
    expect(text).toContain("Suggestions:");
    expect(text).toContain('Suggested copy: "Book a free demo"');
    expect(text).toContain("Elements to Retain: Typography");
  });

  it("normalizes and formats relative image pins, video timestamps, and carousel card numbers", () => {
    const res = normalizeStructuredReview({
      rawReview: {
        reviewAction: "changes_requested",
        items: [
          {
            categoryId: "visual_design",
            categoryLabel: "Visual Design & Layout",
            optionId: "visual_reposition",
            optionLabel: "Reposition design elements",
            priority: "mandatory",
            assetId: "asset-1",
            slideNumber: 2,
            pin: { xPct: 42.34, yPct: 68.76, number: 1 },
            instructions: "Move badge left",
          },
          {
            categoryId: "video_pacing",
            categoryLabel: "Editing, Pacing & Audio",
            optionId: "vid_transitions",
            optionLabel: "Change transitions",
            priority: "suggestion",
            assetId: "asset-2",
            timestampSec: 14.2,
            timestampEndSec: 19.8,
            instructions: "Smooth cut here",
          },
        ],
      },
      decision: "changes_requested",
      feedbackText: "",
      phase: "final",
      revision: 3,
      uid: "client-1",
      reviewerName: "Asha",
      now: 1700000000000,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.round.items[0].slideNumber).toBe(2);
    expect(res.round.items[0].pin).toEqual({ xPct: 42.3, yPct: 68.8, number: 1 });
    expect(res.round.items[1].timestampSec).toBe(14.2);
    expect(res.round.items[1].timestampEndSec).toBe(19.8);
    expect(res.summaryText).toContain("Card #2 | Pin #1 (42.3%, 68.8%)");
    expect(res.summaryText).toContain("@ 0:14–0:19");
  });
});
