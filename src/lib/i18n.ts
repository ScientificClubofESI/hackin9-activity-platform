import { PRODUCT_NAME } from "@/lib/brand";

/**
 * Centralized UI strings for HackPoints (English).
 * All content coming from config.json (event name, team names, activity names, labels, etc.)
 * is rendered dynamically from config/database rather than hardcoded here.
 */
export const UI_TEXT = {
  common: {
    loading: "Loading...",
    save: "Save",
    confirm: "Confirm",
    cancel: "Cancel",
    submit: "Submit",
    back: "Back",
    logout: "Log out",
    status: "Status",
    total: "Total",
    timestamp: "Time",
    none: "None",
    noData: "No entries recorded yet.",
    unexpectedError: "An unexpected error occurred. Please try again.",
    unauthorized: "Session expired or unauthorized. Please sign in again.",
    forbidden: "You do not have permission to perform this action.",
  },
  access: {
    title: `${PRODUCT_NAME} access`,
    roleSelectLabel: "Team or Role",
    roleSelectPlaceholder: "Choose a team or role...",
    technicalTeamLabel: "Technical Team",
    codeLabel: "4-digit access code",
    codePlaceholder: "••••",
    techPasswordLabel: "Password",
    techPasswordPlaceholder: "Enter password",
    submitButton: "Sign in",
    signingIn: "Signing in...",
    invalidCodeError: "Invalid access code. Please check your code and try again.",
    invalidPasswordError:
      "Invalid password. Please check your password and try again.",
    lockedOutError: "Too many failed attempts. Please wait before trying again.",
    teamPrefix: "Team",
  },
  team: {
    pageTitle: "Team Dashboard",
    membersLabel: "Members",
    historyTitle: "Activity & Point History",
    historyEmpty: "No point movements recorded for this team yet.",
    totalLabel: "Current Total",
    manualEntryLabel: "Manual adjustment",
    purchaseLabel: "Purchase",
    transferLabel: "Transfer",
    correctionOfLabel: "Correction",
    cancelledBadge: "Cancelled",
    resultLabel: "Result",
  },
  tech: {
    navTitle: "Technical Team",
    organizerLabel: "Organizer",
    organizerPlaceholder: "Select organizer...",
    organizerRequired:
      "Select your organizer name in the top bar before recording or modifying points.",
    nav: {
      ranking: "Ranking",
      teams: "Team Management",
      activities: "Activities",
      purchases: "Purchases",
      transfers: "Transfers",
      corrections: "Corrections",
      evaluations: "Evaluations",
    },
    ranking: {
      title: "Global Ranking",
      subtitle: "Live standings computed from non-cancelled movements.",
      bigScreenEnable: "Big Screen Mode",
      bigScreenExit: "Exit Big Screen",
      rankHeader: "Rank",
      teamHeader: "Team",
      movementsHeader: "Entries",
      totalHeader: "Total",
      liveBadge: "Live",
    },
    activities: {
      hubTitle: "Activities",
      hubSubtitle: "Select an activity to score teams or review progress.",
      referenceBadge: "Available",
      comingSoonBadge: "Coming soon",
      openActivity: "Open activity",
      comingSoonNote: "Activity scoring screen coming soon.",
      liveBadge: "Live",
      liveInfoNote: "Points are added to the team total as soon as you save a change.",
      findTheWordLiveNote:
        "Points are added to the team total as soon as you save a change.",
      pitchLiveNote:
        "Points are added to the team total as soon as you save a change.",
      rankingLiveNote:
        "Points are added to the team total as soon as you save a change.",
      checkinLiveNote:
        "Points are added to the team total as soon as you save a change.",
      selectTeamLabel: "Target team",
      selectTeamPlaceholder: "Select a team...",
      lettersLabel: "Validated letters count",
      wordsLabel: "Valid words count",
      wordsListLabel: "Validated words (optional, comma or newline separated)",
      absentLabel: "Team did not play (absent — 0 points)",
      previewTitle: "Computed Score Preview",
      scaleTitle: "Scoring Scale",
      confirmScreenTitle: "Confirm Activity Submission",
      confirmScreenDesc:
        "Review the computed points below before saving to the ledger.",
      confirmSubmit: "Confirm",
      submitting: "Recording...",
      successMessage: "Score recorded and ranking updated.",
      duplicateError:
        "An active entry already exists for this team and activity. Use Corrections to replace it.",
    },
    corrections: {
      title: "Corrections & Manual Adjustments",
      subtitle:
        "Inspect full team history, cancel or replace movements atomically, or add manual adjustments.",
      selectTeamLabel: "Team",
      selectTeamPlaceholder: "Choose a team...",
      historyTitle: "Team Ledger (Active & Cancelled)",
      cancelButton: "Cancel",
      correctButton: "Correct",
      cancelConfirmTitle: "Cancel Movement?",
      cancelConfirmMessage:
        "This marks the movement as cancelled and records your organizer name and timestamp.",
      cancelTransferWarning:
        "This is a transfer movement: cancelling it will automatically cancel BOTH sides sharing this transfer.",
      correctModalTitle: "Correct Movement",
      correctModalDesc:
        "Cancels the current movement and inserts a replacement referencing it in one transaction.",
      newPointsLabel: "Replacement points (non-zero)",
      newLabelLabel: "Label (optional)",
      manualTitle: "Manual Point Adjustment",
      manualDesc: "Record a manual positive or negative point movement.",
      manualActivityLabel: "Activity",
      manualCustomLabel: "Label / Note",
      manualPointsLabel: "Points (positive or negative, non-zero)",
      manualSubmit: "Record manual entry",
      manualSuccess: "Manual movement recorded.",
      cancelSuccess: "Movement cancelled.",
      correctSuccess: "Movement corrected.",
    },
  },
  metadata: {
    siteName: PRODUCT_NAME,
    titleTemplate: `%s · ${PRODUCT_NAME}`,
    socialTitle: (eventName: string) =>
      eventName ? `${PRODUCT_NAME} · ${eventName}` : PRODUCT_NAME,
    description: (eventName: string) =>
      eventName
        ? `${PRODUCT_NAME} activity points and live presentation evaluation for ${eventName}.`
        : `${PRODUCT_NAME} activity points and live presentation evaluation.`,
    socialImageAlt: (eventName: string) =>
      eventName ? `${PRODUCT_NAME}, ${eventName}` : PRODUCT_NAME,
  },
} as const;
