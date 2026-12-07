export const REALTIME_CHANNEL = "hackpoints-live";

export type BroadcastEventName =
  | "ranking_updated"
  | "evaluation_received"
  | "evaluation_window_updated"
  | "activity_state_updated"
  | "organizers_updated";
