"use client";

import { useState } from "react";
import { Check, Inbox, LogOut, Play, Star, Trash2 } from "lucide-react";
import { HeaderMenu } from "@/components/shells";
import {
  ActivityHeader,
  CheckinView,
  ConfirmationScreen,
  CounterTable,
  PodiumRanking,
  TeamActivityTable,
} from "@/components/activity";
import { ActivitiesHubView } from "@/components/tech/ActivitiesHubView";
import { FindTheWordView } from "@/components/tech/FindTheWordView";
import { PurchasesView } from "@/components/tech/PurchasesView";
import { TransfersView } from "@/components/tech/TransfersView";
import { TeamSetupForm } from "@/components/team/TeamSetupForm";
import { EvaluateTopBar, EvaluateView } from "@/components/evaluation/EvaluateView";
import { EvaluationBar } from "@/components/evaluation/EvaluationBar";
import { CurrentTeamButton } from "@/components/evaluations/LiveEvaluationsView";
import { TechEvaluateView } from "@/components/evaluations/TechEvaluateView";
import { WheelView } from "@/components/evaluations/WheelView";
import { WinnerPopup } from "@/components/evaluations/WinnerPopup";
import {
  Alert,
  Badge,
  BrandLogo,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Counter,
  EmptyState,
  Input,
  LiveConnectionBadge,
  Modal,
  PageContainer,
  Select,
  type SelectOtherValue,
  Spinner,
  Switch,
  Table,
  Tabs,
  Textarea,
  TopProgressBar,
} from "@/components/ui";
import { PRODUCT_NAME } from "@/lib/brand";
import { formatGrantedTime } from "@/lib/evaluations/validation";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";

export interface DesignShowcaseOfferConfig {
  slotPrice: number;
  baseDurationMinutes: number;
  extraTimeTiers: Array<{ addedSeconds: number; totalCost: number }>;
}

const DEFAULT_OFFER_PREVIEW_CONFIG: DesignShowcaseOfferConfig = {
  slotPrice: 25,
  baseDurationMinutes: 10,
  extraTimeTiers: [
    { addedSeconds: 30, totalCost: 12 },
    { addedSeconds: 60, totalCost: 17 },
    { addedSeconds: 90, totalCost: 20 },
    { addedSeconds: 120, totalCost: 25 },
  ],
};

interface SampleRow {
  teamNumber: number;
  name: string;
  status: "open" | "upcoming" | "closed";
  points: number;
  note: string;
}

const SAMPLE_ROWS: SampleRow[] = [
  {
    teamNumber: 1,
    name: "Team Alpha",
    status: "open",
    points: 68,
    note: "Find the Word: 12 letters, 3 words (20 HP). Slot #2 reserved.",
  },
  {
    teamNumber: 2,
    name: "Team Bravo",
    status: "upcoming",
    points: 52,
    note: "Shark Tank Pitch: 2nd place (24 HP).",
  },
  {
    teamNumber: 3,
    name: "Team Charlie",
    status: "closed",
    points: 41,
    note: "On-Time Check-in: 4/4 members validated.",
  },
];

export function DesignShowcase({
  offerConfig = DEFAULT_OFFER_PREVIEW_CONFIG,
}: {
  offerConfig?: DesignShowcaseOfferConfig;
} = {}) {
  const firstTier = offerConfig.extraTimeTiers[0] ?? {
    addedSeconds: 30,
    totalCost: 12,
  };
  const [switchOn, setSwitchOn] = useState(true);
  const [switchOff, setSwitchOff] = useState(false);
  const [counterVal, setCounterVal] = useState(4);
  const [modalOpen, setModalOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [selectVal, setSelectVal] = useState("1");
  const [selectDefaultVal, setSelectDefaultVal] = useState("");
  const [selectSearchVal, setSelectSearchVal] = useState("3");
  const [selectOtherListVal, setSelectOtherListVal] = useState<SelectOtherValue>(
    { kind: "option", value: "Hamza" },
  );
  const [selectOtherConfirmedVal, setSelectOtherConfirmedVal] =
    useState<SelectOtherValue>({ kind: "other", text: "Tariq Ben Ali" });
  const [scrollbarSelectVal, setScrollbarSelectVal] = useState("6");

  const longTeamOptions = [
    "Team Alpha",
    "Team Bravo",
    "Team Charlie",
    "Team Delta",
    "Team Echo",
    "Team Foxtrot",
    "Team Golf",
    "Team Hotel",
    "Team India",
    "Team Juliet",
    "Team Kilo",
  ];

  const extendedScrollbarOptions = [
    ...longTeamOptions,
    "Team Lima",
    "Team Mike",
    "Team November",
    "Team Oscar",
    "Team Papa",
  ];

  const scrollbarTableRows = [
    {
      teamNumber: 1,
      name: "Team Alpha",
      checkin: "+15 HP",
      findTheWord: "+18 HP",
      secretCard: "+12 HP",
      sharkTank: "+34 HP",
      randomObject: "+10 HP",
      purchases: `-${firstTier.totalCost} HP`,
      transfers: "+10 HP",
      total: "89 HP",
    },
    {
      teamNumber: 2,
      name: "Team Bravo",
      checkin: "+15 HP",
      findTheWord: "+11 HP",
      secretCard: "+16 HP",
      sharkTank: "+24 HP",
      randomObject: "+6 HP",
      purchases: `-${offerConfig.slotPrice} HP`,
      transfers: "-10 HP",
      total: "17 HP",
    },
    {
      teamNumber: 3,
      name: "Team Charlie",
      checkin: "+5 HP",
      findTheWord: "+20 HP",
      secretCard: "+8 HP",
      sharkTank: "+14 HP",
      randomObject: "+13 HP",
      purchases: "0 HP",
      transfers: "0 HP",
      total: "60 HP",
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--color-background)]">
      <header className="border-b border-[var(--color-border-dark)] bg-[var(--color-background)]">
        <PageContainer
          variant="fluid"
          className="flex items-center justify-between gap-3 py-4"
        >
          <div className="flex items-center gap-3">
            <BrandLogo variant="textual" height={30} />
            <Badge variant="cyan">{`${PRODUCT_NAME} · DESIGN SYSTEM`}</Badge>
          </div>
          <span className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
            Development-only visual review
          </span>
        </PageContainer>
      </header>

      <PageContainer as="main" variant="fluid" className="space-y-6 py-8">
        {/* Brand Logos & Tokens */}
        <Card>
          <CardHeader>
            <CardTitle>Brand Logos & Surface Tokens</CardTitle>
            <CardDescription>
              Unmodified brand marks on navy canvas and dark surface tokens.
            </CardDescription>
          </CardHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex items-center justify-between rounded-[var(--radius-md)] border border-[var(--color-border-dark)] bg-[var(--color-background)] p-4">
              <BrandLogo variant="textual" height={36} />
              <Badge variant="muted">TextualLogo.svg</Badge>
            </div>
            <div className="flex items-center justify-between rounded-[var(--radius-md)] border border-[var(--color-border-dark)] bg-[var(--color-background)] p-4">
              <BrandLogo variant="mark" height={44} />
              <Badge variant="muted">MainLogo.svg</Badge>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: "Background", token: "--color-background" },
              { label: "Surface", token: "--color-surface-dark" },
              { label: "Cyan", token: "--color-brand-cyan" },
              { label: "Blue", token: "--color-brand-blue" },
              { label: "Success", token: "--color-success" },
              { label: "Warning", token: "--color-warning" },
              { label: "Danger", token: "--color-danger" },
              { label: "Muted Text", token: "--color-text-muted" },
            ].map((swatch) => (
              <div
                key={swatch.token}
                className="flex items-center gap-2.5 rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] p-2.5"
              >
                <span
                  aria-hidden="true"
                  className="h-7 w-7 shrink-0 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)]"
                  style={{ backgroundColor: `var(${swatch.token})` }}
                />
                <div className="min-w-0">
                  <p className="truncate text-[var(--text-xs)] font-medium text-[var(--color-text-primary)]">
                    {swatch.label}
                  </p>
                  <p className="truncate text-[var(--text-xs)] text-[var(--color-text-muted)]">
                    {swatch.token}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* Typography Hierarchy */}
        <Card>
          <CardHeader>
            <CardTitle>Typography Hierarchy (Plus Jakarta Sans)</CardTitle>
            <CardDescription>
              Humanist-geometric primary typeface paired with Noto Sans Arabic for RTL user content, structured across four intentional weights: Regular (400), Medium (500), Semibold (600), and Bold (700) reserved for key metrics.
            </CardDescription>
          </CardHeader>

          <div className="space-y-3">
            <div className="rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] p-4 space-y-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--color-border-dark)] pb-2">
                <span className="text-[var(--text-2xl)] font-semibold leading-[var(--leading-tight)] tracking-[var(--tracking-tight)] text-[var(--color-text-primary)]">
                  Page Heading (H1) — Team Management
                </span>
                <span className="text-[var(--text-xs)] tabular-nums text-[var(--color-text-muted)]">
                  --text-2xl · 600 Semibold
                </span>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--color-border-dark)] pb-2">
                <span className="text-[var(--text-xl)] font-semibold leading-[var(--leading-snug)] tracking-[var(--tracking-heading)] text-[var(--color-text-primary)]">
                  Card &amp; Section Title (H2) — Presentation Order
                </span>
                <span className="text-[var(--text-xs)] tabular-nums text-[var(--color-text-muted)]">
                  --text-xl · 600 Semibold
                </span>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--color-border-dark)] pb-2">
                <span className="text-[var(--text-base)] font-semibold leading-[var(--leading-snug)] text-[var(--color-text-primary)]">
                  Subsection &amp; Activity Title (H3) — Secret Card Deduction
                </span>
                <span className="text-[var(--text-xs)] tabular-nums text-[var(--color-text-muted)]">
                  --text-base / --text-lg · 600 Semibold
                </span>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--color-border-dark)] pb-2">
                <span className="text-[var(--text-sm)] font-normal leading-[var(--leading-normal)] text-[var(--color-text-muted)]">
                  Body copy &amp; descriptions — Scores update automatically as activities and purchases are recorded.
                </span>
                <span className="text-[var(--text-xs)] tabular-nums text-[var(--color-text-muted)]">
                  --text-sm · 400 Regular
                </span>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--color-border-dark)] pb-2">
                <span className="text-[var(--text-sm)] font-medium text-[var(--color-text-primary)]">
                  Form Label &amp; Navigation Item
                </span>
                <span className="text-[var(--text-xs)] tabular-nums text-[var(--color-text-muted)]">
                  --text-sm · 500 Medium
                </span>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-[var(--text-2xl)] font-bold tabular-nums text-[var(--color-brand-cyan)]">
                  +164 HP · #1
                </span>
                <span className="text-[var(--text-xs)] tabular-nums text-[var(--color-text-muted)]">
                  Scoreboard Metric · 700 Bold · tabular-nums
                </span>
              </div>
            </div>
          </div>
        </Card>

        {/* Layout Tokens & PageContainer Variants */}
        <Card>
          <CardHeader>
            <CardTitle>Layout Tokens &amp; PageContainer</CardTitle>
            <CardDescription>
              Shared responsive container variants bound strictly to tokens in src/styles/theme.css (--layout-gutter, --layout-max-width-fluid, --layout-max-width-form, --layout-max-width-narrow, --layout-prose-max).
            </CardDescription>
          </CardHeader>

          <div className="space-y-3">
            {(
              [
                {
                  variant: "fluid",
                  label: 'variant="fluid" — Tech & Team Shells (2560px cap + fluid gutter)',
                },
                {
                  variant: "form",
                  label: 'variant="form" — Evaluations & Form Sub-Blocks (720px max)',
                },
                {
                  variant: "narrow",
                  label: 'variant="narrow" — Access & Team Setup Shells (480px max)',
                },
              ] as const
            ).map((entry) => (
              <div
                key={entry.variant}
                className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-border-dark)] bg-[var(--color-background)] py-3"
              >
                <PageContainer variant={entry.variant}>
                  <div className="rounded-[var(--radius-sm)] border border-[var(--color-brand-cyan)]/40 bg-[var(--color-surface-dark)] px-3 py-2 text-[var(--text-xs)] font-medium text-[var(--color-brand-cyan)]">
                    {entry.label}
                  </div>
                </PageContainer>
              </div>
            ))}
          </div>
        </Card>

        {/* Buttons */}
        <Card>
          <CardHeader>
            <CardTitle>Buttons</CardTitle>
            <CardDescription>
              Solid fills, pill and control shapes, loading and disabled states.
            </CardDescription>
          </CardHeader>
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary">
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>Primary Action</span>
              </Button>
              <Button variant="secondary">
                <Play className="h-4 w-4" aria-hidden="true" />
                <span>Secondary</span>
              </Button>
              <Button variant="danger">
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>Danger Action</span>
              </Button>
              <Button variant="ghost">Ghost</Button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" size="sm">
                Small
              </Button>
              <Button variant="primary" size="md">
                Medium
              </Button>
              <Button variant="primary" size="lg">
                Large
              </Button>
              <Button variant="primary" shape="control">
                Control Radius
              </Button>
              <Button variant="primary" loading>
                Pending Action
              </Button>
              <Button variant="secondary" loading>
                In Flight
              </Button>
              <Button variant="secondary" disabled>
                Disabled
              </Button>
            </div>
          </div>
        </Card>

        {/* Form Controls */}
        <Card>
          <CardHeader>
            <CardTitle>Form Controls, Switch & Counter</CardTitle>
            <CardDescription>
              44px+ touch targets, accessible labels, validation states, and RTL support.
            </CardDescription>
          </CardHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Standard Input"
              placeholder="Enter team code"
              hint="4 numeric digits"
            />
            <Input
              label="Error State"
              defaultValue="12"
              error="Code must be 4 digits."
            />
            <Input
              label="Success State"
              defaultValue="4821"
              success="Verified code."
            />
            <Input label="Disabled Input" defaultValue="Locked" disabled />

            <Select
              label="Select — Default"
              value={selectDefaultVal}
              onChange={(e) => setSelectDefaultVal(e.target.value)}
            >
              <option value="">Choose a team...</option>
              <option value="1">{formatTeamLabel(1, "Team Alpha")}</option>
              <option value="2">{formatTeamLabel(2, "Team Bravo")}</option>
            </Select>

            <Select
              label="Select — Selected & Disabled Option"
              value={selectVal}
              onChange={(e) => setSelectVal(e.target.value)}
              hint="Option 2 is dimmed and disabled"
            >
              <option value="1">{formatTeamLabel(1, "Team Alpha")}</option>
              <option value="2" disabled>
                {`${formatTeamLabel(2, "Team Bravo")} (Recorded)`}
              </option>
              <option value="3">{formatTeamLabel(3, "Team Charlie")}</option>
            </Select>

            <Select
              label="Select — Error State"
              value=""
              onChange={() => undefined}
              error="Please select a target team."
            >
              <option value="">Select a team...</option>
              <option value="1">{formatTeamLabel(1, "Team Alpha")}</option>
            </Select>

            <Select
              label="Select — Long List (>8 options with Search)"
              value={selectSearchVal}
              onChange={(e) => setSelectSearchVal(e.target.value)}
              hint="Search input appears automatically when >8 options exist"
            >
              <option value="">Choose a team...</option>
              {longTeamOptions.map((name, idx) => (
                <option
                  key={name}
                  value={String(idx + 1)}
                  disabled={idx === 4}
                >
                  {`${formatTeamLabel(idx + 1, name)}${idx === 4 ? " (Served)" : ""}`}
                </option>
              ))}
            </Select>

            <div className="sm:col-span-2 pb-56">
              <Select
                label="Select — Open Panel Preview"
                value="1"
                initialOpen
                onChange={() => undefined}
                hint="Interactive custom listbox using theme tokens"
              >
                <option value="1">{formatTeamLabel(1, "Team Alpha")}</option>
                <option value="2" disabled>
                  {`${formatTeamLabel(2, "Team Bravo")} (Taken)`}
                </option>
                <option value="3">{formatTeamLabel(3, "Team Charlie")}</option>
              </Select>
            </div>

            <Select
              label="Select with Other — List State"
              allowOther
              otherLabel="Other..."
              otherPlaceholder="Organizer name"
              value={selectOtherListVal}
              onChange={setSelectOtherListVal}
              hint="Choose Other... to replace the select with a text input"
            >
              <option value="Hamza">Hamza</option>
              <option value="Sarah">Sarah</option>
            </Select>

            <Select
              label="Select with Other — Input State"
              allowOther
              otherLabel="Other..."
              otherPlaceholder="Type organizer name..."
              initialOtherEditing
              value={{ kind: "other", text: "" }}
              onChange={() => undefined}
              hint="Press Enter/blur to confirm or Back to list to cancel"
            >
              <option value="Hamza">Hamza</option>
            </Select>

            <Select
              label="Select with Other — Invalid State"
              allowOther
              otherLabel="Other..."
              otherPlaceholder="Type organizer name..."
              initialOtherEditing
              value={{ kind: "other", text: "" }}
              onChange={() => undefined}
              error="Organizer name must be between 2 and 40 characters."
            >
              <option value="Hamza">Hamza</option>
            </Select>

            <Select
              label="Select with Other — Confirmed State"
              allowOther
              otherLabel="Other..."
              otherPlaceholder="Organizer name"
              value={selectOtherConfirmedVal}
              onChange={setSelectOtherConfirmedVal}
              hint="Shows confirmed text with Edit pencil and Back to list"
            >
              <option value="Hamza">Hamza</option>
              <option value="Sarah">Sarah</option>
            </Select>

            <Counter
              label="Validated Letters"
              value={counterVal}
              onChange={setCounterVal}
              min={0}
              max={20}
              hint="Range: 0 to 20"
            />

            <Switch
              label="Evaluation Window Open"
              description="Allows live submissions from attendees."
              checked={switchOn}
              onChange={setSwitchOn}
            />
            <Switch
              label="Team Absent (Disabled Preview)"
              checked={switchOff}
              onChange={setSwitchOff}
              disabled
            />
          </div>

          <div className="mt-4">
            <Textarea
              label="Justification (Supports Arabic RTL via dir='auto')"
              rows={2}
              defaultValue="تقديم واضح ومنظم مع عرض تقني ممتاز"
              hint="10 to 300 characters"
            />
          </div>
        </Card>

        {/* Badges & Alerts */}
        <Card>
          <CardHeader>
            <CardTitle>Badges & Alerts</CardTitle>
            <CardDescription>
              Status tags and feedback banners paired with icons.
            </CardDescription>
          </CardHeader>
          <div className="flex flex-wrap gap-2">
            <Badge variant="cyan">Active / Live</Badge>
            <Badge variant="open">Open</Badge>
            <Badge variant="upcoming">Upcoming</Badge>
            <Badge variant="closed">Closed</Badge>
            <Badge variant="blue">Technical Team</Badge>
            <Badge variant="warning">Warning</Badge>
            <Badge variant="danger">Cancelled</Badge>
            <Badge variant="muted">TODO</Badge>
            <LiveConnectionBadge state="live" />
            <LiveConnectionBadge state="reconnecting" />
          </div>
          <div className="mt-4 grid gap-3">
            <Alert variant="info">
              Informational notice for the active session.
            </Alert>
            <Alert variant="success">
              Score recorded and ranking updated cleanly.
            </Alert>
            <Alert variant="warning">
              Lockout warning: 1 attempt remaining before cooldown.
            </Alert>
            <Alert variant="error">
              Invalid access code. Please verify and try again.
            </Alert>
          </div>
        </Card>

        {/* Expandable Table & Big Screen Variant */}
        <Card>
          <CardHeader>
            <CardTitle>Expandable Table</CardTitle>
            <CardDescription>
              High-contrast dark table with expandable row details.
            </CardDescription>
          </CardHeader>
          <Table<SampleRow>
            rows={SAMPLE_ROWS}
            getRowKey={(r) => r.teamNumber}
            renderExpandedRow={(r) => (
              <p className="text-[var(--color-text-muted)]">{r.note}</p>
            )}
            columns={[
              {
                key: "num",
                header: "#",
                cell: (r) => (
                  <span className="font-bold tabular-nums text-[var(--color-brand-cyan)]">
                    #{r.teamNumber}
                  </span>
                ),
              },
              {
                key: "name",
                header: "Team",
                cell: (r) => (
                  <span className="font-bold text-[var(--color-text-primary)]">
                    {r.name}
                  </span>
                ),
              },
              {
                key: "status",
                header: "Status",
                cell: (r) => <Badge variant={r.status}>{r.status}</Badge>,
              },
              {
                key: "points",
                header: "Total",
                align: "right",
                cell: (r) => (
                  <span className="font-bold tabular-nums text-[var(--color-brand-cyan)]">
                    {r.points} HP
                  </span>
                ),
              },
            ]}
          />
        </Card>

        {/* Scrollbars */}
        <Card>
          <CardHeader>
            <CardTitle>Scrollbars</CardTitle>
            <CardDescription>
              Theme-token scrollbars for desktop pointer devices (10px page-level
              default, 6px thin inner panels, native dark overlay on touch).
              Hover or drag any thumb below to preview the cyan active state.
            </CardDescription>
          </CardHeader>

          <div className="space-y-6">
            {/* Hover & Active State Tokens */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                {
                  label: "Track",
                  token: "--scrollbar-track",
                  bg: "var(--scrollbar-track)",
                },
                {
                  label: "Thumb (Normal)",
                  token: "--scrollbar-thumb",
                  bg: "var(--scrollbar-thumb)",
                },
                {
                  label: "Thumb (Hover)",
                  token: "--scrollbar-thumb-hover",
                  bg: "var(--scrollbar-thumb-hover)",
                },
                {
                  label: "Thumb (Active)",
                  token: "--scrollbar-thumb-active",
                  bg: "var(--scrollbar-thumb-active)",
                },
              ].map((item) => (
                <div
                  key={item.token}
                  className="flex items-center gap-2.5 rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] p-2.5"
                >
                  <span
                    aria-hidden="true"
                    className="h-7 w-7 shrink-0 rounded-[var(--scrollbar-radius)] border border-[var(--color-border-strong)]"
                    style={{ backgroundColor: item.bg }}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-[var(--text-xs)] font-medium text-[var(--color-text-primary)]">
                      {item.label}
                    </p>
                    <p className="truncate text-[var(--text-xs)] text-[var(--color-text-muted)]">
                      {item.token}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* Page-Level (.scrollbar-default) vs Inner Panel (.scrollbar-thin) */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]">
                    Page-Level Scrollbar (.scrollbar-default)
                  </p>
                  <Badge variant="muted">10px · 2px inset</Badge>
                </div>
                <div
                  tabIndex={0}
                  aria-label="Page-level scrollbar preview"
                  className="h-44 overflow-y-auto rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] p-3 scrollbar-default"
                >
                  <ul className="space-y-2 text-[var(--text-sm)] text-[var(--color-text-muted)]">
                    {Array.from({ length: 14 }, (_, idx) => (
                      <li
                        key={idx}
                        className="flex items-center justify-between rounded-[var(--radius-sm)] border border-[var(--color-border-dark)] bg-[var(--color-surface-dark)] px-3 py-2"
                      >
                        <span className="font-bold text-[var(--color-text-primary)]">
                          {`Page section ${idx + 1}`}
                        </span>
                        <span className="tabular-nums text-[var(--text-xs)]">
                          10px track
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]">
                    Inner Panel Scrollbar (.scrollbar-thin)
                  </p>
                  <Badge variant="cyan">6px · 1px inset</Badge>
                </div>
                <div
                  tabIndex={0}
                  aria-label="Inner panel thin scrollbar preview"
                  className="h-44 overflow-y-auto rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] p-3 scrollbar-thin"
                >
                  <ul className="space-y-2 text-[var(--text-sm)] text-[var(--color-text-muted)]">
                    {extendedScrollbarOptions.map((team, idx) => (
                      <li
                        key={team}
                        className="flex items-center justify-between rounded-[var(--radius-sm)] border border-[var(--color-border-dark)] bg-[var(--color-surface-dark)] px-3 py-2"
                      >
                        <span className="font-bold text-[var(--color-text-primary)]">
                          {formatTeamLabel(idx + 1, team)}
                        </span>
                        <Badge variant="open" className="tabular-nums">
                          {`${(idx + 1) * 5} HP`}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            {/* Horizontally Scrollable Table */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]">
                  Horizontally Scrollable Table (.scrollbar-thin)
                </p>
                <Badge variant="muted">Horizontal overflow</Badge>
              </div>
              <PageContainer variant="form" centered={false} withGutter={false}>
                <Table<(typeof scrollbarTableRows)[number]>
                  rows={scrollbarTableRows}
                  getRowKey={(r) => r.teamNumber}
                  caption="Scrollbar showcase horizontal table"
                  columns={[
                    {
                      key: "team",
                      header: "Team",
                      headerClassName: "whitespace-nowrap",
                      cellClassName: "whitespace-nowrap",
                      cell: (r) => (
                        <span className="font-bold text-[var(--color-text-primary)]">
                          {formatTeamLabel(r.teamNumber, r.name)}
                        </span>
                      ),
                    },
                    {
                      key: "checkin",
                      header: "Check-in",
                      headerClassName: "whitespace-nowrap",
                      cellClassName: "whitespace-nowrap tabular-nums",
                      cell: (r) => r.checkin,
                    },
                    {
                      key: "ftw",
                      header: "Find the Word",
                      headerClassName: "whitespace-nowrap",
                      cellClassName: "whitespace-nowrap tabular-nums",
                      cell: (r) => r.findTheWord,
                    },
                    {
                      key: "secret",
                      header: "Secret Card",
                      headerClassName: "whitespace-nowrap",
                      cellClassName: "whitespace-nowrap tabular-nums",
                      cell: (r) => r.secretCard,
                    },
                    {
                      key: "shark",
                      header: "Shark Tank",
                      headerClassName: "whitespace-nowrap",
                      cellClassName: "whitespace-nowrap tabular-nums",
                      cell: (r) => r.sharkTank,
                    },
                    {
                      key: "random",
                      header: "Random Object",
                      headerClassName: "whitespace-nowrap",
                      cellClassName: "whitespace-nowrap tabular-nums",
                      cell: (r) => r.randomObject,
                    },
                    {
                      key: "purchases",
                      header: "Purchases",
                      headerClassName: "whitespace-nowrap",
                      cellClassName: "whitespace-nowrap tabular-nums",
                      cell: (r) => r.purchases,
                    },
                    {
                      key: "transfers",
                      header: "Transfers",
                      headerClassName: "whitespace-nowrap",
                      cellClassName: "whitespace-nowrap tabular-nums",
                      cell: (r) => r.transfers,
                    },
                    {
                      key: "total",
                      header: "Total",
                      align: "right",
                      headerClassName: "whitespace-nowrap",
                      cellClassName: "whitespace-nowrap",
                      cell: (r) => (
                        <span className="font-bold tabular-nums text-[var(--color-brand-cyan)]">
                          {r.total}
                        </span>
                      ),
                    },
                  ]}
                />
              </PageContainer>
            </div>

            {/* Select Panel With Long List */}
            <PageContainer
              variant="narrow"
              centered={false}
              withGutter={false}
              className="pb-72"
            >
              <Select
                label="Select Panel — Long Scrollable List (.scrollbar-thin)"
                value={scrollbarSelectVal}
                initialOpen
                onChange={(e) => setScrollbarSelectVal(e.target.value)}
                hint="Listbox uses .scrollbar-thin with cyan hover/active thumb"
              >
                {extendedScrollbarOptions.map((name, idx) => (
                  <option key={name} value={String(idx + 1)}>
                    {formatTeamLabel(idx + 1, name)}
                  </option>
                ))}
              </Select>
            </PageContainer>
          </div>
        </Card>

        {/* Shared Activity Foundation */}
        <div className="space-y-4">
          <ActivityHeader
            name="Find the Word"
            ruleType="letters_words_counter"
            params={{
              points_per_letter: 1,
              points_per_word: 3,
              floor_points: 5,
              cap_points: 20,
              absence_points: 0,
            }}
            minPoints={0}
            maxPoints={20}
            currencyShort="HP"
            recordedCount={4}
            totalTeams={11}
          />

          <TeamActivityTable
            rows={[
              { teamNumber: 1, teamName: "Team Alpha", status: "scored", points: 18 },
              { teamNumber: 2, teamName: "Team Bravo", status: "absent", points: 0 },
            ]}
            renderExpandedRow={(r) => (
              <span className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                Detailed activity state for {r.teamName}
              </span>
            )}
            columns={[
              {
                key: "team",
                header: "Team",
                cell: (r) => (
                  <span className="font-bold text-[var(--color-text-primary)]">
                    {formatTeamLabel(r.teamNumber, r.teamName)}
                  </span>
                ),
              },
              {
                key: "status",
                header: "Status",
                cell: (r) => (
                  <Badge variant={r.status === "scored" ? "open" : "closed"}>
                    {r.status}
                  </Badge>
                ),
              },
              {
                key: "points",
                header: "Points",
                align: "right",
                cell: (r) => (
                  <span className="font-bold tabular-nums text-[var(--color-brand-cyan)]">
                    {r.points} HP
                  </span>
                ),
              },
            ]}
          />

          <ConfirmationScreen
            entries={[
              {
                teamNumber: 1,
                teamName: "Team Alpha",
                resultSummary: "9 letters, 3 words",
                points: 18,
              },
            ]}
            currencyShort="HP"
            organizerName="Hamza"
            submitting={false}
            error={null}
            onConfirm={() => undefined}
            onBack={() => undefined}
          />

          <PodiumRanking
            previewOnly
            activity={{
              id: "preview_shark_tank",
              name: "Shark Tank Pitch — Live Pitch Mode",
              rule_type: "ranking",
              params: {
                podium_points: [34, 24, 14],
                participation_points: 4,
                participation_default: "absent",
                absence_points: 0,
              },
              min_points: 0,
              max_points: 34,
              status: "open",
            }}
            teams={[
              { number: 1, name: "Team Alpha" },
              { number: 2, name: "Team Beta" },
              { number: 3, name: "Team Gamma" },
              { number: 4, name: "Team Delta" },
            ]}
            initialStates={[
              { team_number: 1, status: "pitched", place: 1, data: {} },
              { team_number: 2, status: "pitched", place: 2, data: {} },
              { team_number: 3, status: "pitched", place: null, data: {} },
            ]}
            initialMovements={[
              { team_number: 1, points: 34, entered_by: "Hamza" },
              { team_number: 2, points: 24, entered_by: "Hamza" },
              { team_number: 3, points: 4, entered_by: "Hamza" },
            ]}
            initialTotals={[
              { team_number: 1, total: 54 },
              { team_number: 2, total: 39 },
              { team_number: 3, total: 14 },
              { team_number: 4, total: 10 },
            ]}
            currencyShort="HP"
          />

          <PodiumRanking
            previewOnly
            activity={{
              id: "preview_random_object",
              name: "Podium Ranking — Participation Default: Present",
              rule_type: "ranking",
              params: {
                podium_points: [15, 13, 10],
                participation_points: 6,
                participation_default: "present",
                absence_points: 0,
              },
              min_points: 0,
              max_points: 15,
              status: "open",
            }}
            teams={[
              { number: 1, name: "Team Alpha" },
              { number: 2, name: "Team Beta" },
              { number: 3, name: "Team Gamma" },
              { number: 4, name: "Team Delta" },
            ]}
            initialStates={[
              { team_number: 1, status: "present", place: 1, data: {} },
              { team_number: 2, status: "present", place: null, data: {} },
              { team_number: 3, status: "present", place: null, data: {} },
              { team_number: 4, status: "absent", place: null, data: {} },
            ]}
            initialMovements={[
              { team_number: 1, points: 15, entered_by: "Hamza" },
              { team_number: 2, points: 6, entered_by: "Hamza" },
              { team_number: 3, points: 6, entered_by: "Hamza" },
            ]}
            initialTotals={[
              { team_number: 1, total: 35 },
              { team_number: 2, total: 16 },
              { team_number: 3, total: 16 },
              { team_number: 4, total: 10 },
            ]}
            earnedCeiling={100}
            currencyShort="HP"
          />

          <CheckinView
            previewOnly
            currencyShort="HP"
            initialSnapshot={{
              activity: {
                id: "preview_checkin",
                name: "On-Time Check-in — Preview",
                rule_type: "member_validation",
                params: {
                  participation_points: 5,
                  min_validated_members: 1,
                  completion_bonus: { top_n: 3, points: 10 },
                  absence_points: 0,
                },
                min_points: 0,
                max_points: 15,
                status: "open",
                finished_at: null,
              },
              earnedCeiling: 100,
              bonusAwardedCount: 1,
              bonusLimit: 3,
              zeroMemberTeamNumbers: [],
              standings: [
                {
                  teamNumber: 1,
                  teamName: "Team Alpha",
                  validatedCount: 2,
                  totalMembers: 2,
                  hasZeroMembers: false,
                  status: "complete",
                  completionTime: "2026-12-03T08:12:40.000Z",
                  completionValidationId: 2,
                  bonusRank: 1,
                  participationPoints: 5,
                  bonusPoints: 10,
                  points: 15,
                  computedPoints: 15,
                  ceilingCapped: false,
                  ceilingReached: false,
                  totalHp: 15,
                  members: [
                    {
                      id: 1,
                      name: "Ali B.",
                      validated: true,
                      validationId: 1,
                      validatedAt: "2026-12-03T08:10:15.000Z",
                      validatedBy: "Hamza",
                    },
                    {
                      id: 2,
                      name: "Sara K.",
                      validated: true,
                      validationId: 2,
                      validatedAt: "2026-12-03T08:12:40.000Z",
                      validatedBy: "Hamza",
                    },
                  ],
                },
                {
                  teamNumber: 2,
                  teamName: "Team Beta",
                  validatedCount: 1,
                  totalMembers: 2,
                  hasZeroMembers: false,
                  status: "incomplete",
                  completionTime: null,
                  completionValidationId: null,
                  bonusRank: null,
                  participationPoints: 5,
                  bonusPoints: 0,
                  points: 5,
                  members: [
                    {
                      id: 3,
                      name: "Karim M.",
                      validated: true,
                      validationId: 3,
                      validatedAt: "2026-12-03T08:15:02.000Z",
                      validatedBy: "Hamza",
                    },
                    {
                      id: 4,
                      name: "Lina R.",
                      validated: false,
                      validationId: null,
                      validatedAt: null,
                      validatedBy: null,
                    },
                  ],
                },
                {
                  teamNumber: 3,
                  teamName: "Team Gamma",
                  validatedCount: 0,
                  totalMembers: 2,
                  hasZeroMembers: false,
                  status: "not_arrived",
                  completionTime: null,
                  completionValidationId: null,
                  bonusRank: null,
                  participationPoints: 0,
                  bonusPoints: 0,
                  points: 0,
                  members: [
                    {
                      id: 5,
                      name: "Yacine D.",
                      validated: false,
                      validationId: null,
                      validatedAt: null,
                      validatedBy: null,
                    },
                    {
                      id: 6,
                      name: "Nour H.",
                      validated: false,
                      validationId: null,
                      validatedAt: null,
                      validatedBy: null,
                    },
                  ],
                },
              ],
            }}
          />

          <FindTheWordView
            previewOnly
            currencyShort="HP"
            activity={{
              id: "preview_find_the_word",
              name: "Find the Word — Preview",
              min_points: 0,
              max_points: 20,
              status: "open",
              params: {
                points_per_letter: 1,
                points_per_word: 3,
                floor_points: 5,
                cap_points: 20,
                absence_points: 0,
              },
            }}
            teams={[
              { number: 1, name: "Team Alpha" },
              { number: 2, name: "Team Beta" },
              { number: 3, name: "Team Gamma" },
            ]}
            initialMovements={[
              {
                id: 1,
                team_number: 1,
                points: 11,
                result: {
                  lettersCount: 5,
                  validWordsCount: 2,
                  words: [
                    { text: "CODE", valid: true },
                    { text: "HACK", valid: true },
                    { text: "XYZ", valid: false },
                  ],
                  detailText: "5 letters + 2 valid words × 3 = 11 points",
                },
                entered_by: "Hamza",
                created_at: "2026-12-03T10:00:00Z",
              },
            ]}
          />

          <CounterTable
            previewOnly
            currencyShort="HP"
            initialSnapshot={{
              activity: {
                id: "preview_secret_card",
                name: "Secret Card Deduction — Preview",
                rule_type: "capped_counter",
                params: {
                  points_per_unit: 2,
                  unit_label: "correct digit",
                  max_units: 4,
                  cap_scope: "per_target",
                  cap_points: 8,
                  floor_points: 0,
                },
                min_points: 0,
                max_points: 80,
                status: "open",
                finished_at: null,
              },
              teams: [
                { number: 1, name: "Team Alpha" },
                { number: 2, name: "Team Beta" },
                { number: 3, name: "Team Gamma" },
                { number: 4, name: "Team Delta" },
                { number: 6, name: "Team Foxtrot" },
              ],
              earnedCeiling: 100,
              rows: [
                {
                  teamNumber: 1,
                  teamName: "Team Alpha",
                  targets: { 4: 2, 6: 1 },
                  legacyCount: 0,
                  simpleCount: 0,
                  perTarget: [
                    {
                      targetTeam: 4,
                      targetName: "Team Delta",
                      digits: 2,
                      rawPoints: 4,
                      points: 4,
                      capped: false,
                    },
                    {
                      targetTeam: 6,
                      targetName: "Team Foxtrot",
                      digits: 1,
                      rawPoints: 2,
                      points: 2,
                      capped: false,
                    },
                  ],
                  totalDigits: 3,
                  points: 6,
                  computedPoints: 6,
                  rawPoints: 6,
                  activityCapped: false,
                  ceilingCapped: false,
                  ceilingReached: false,
                  totalHp: 32,
                  earnedActivityHp: 32,
                },
                {
                  teamNumber: 2,
                  teamName: "Team Beta",
                  targets: { 1: 4 },
                  legacyCount: 0,
                  simpleCount: 0,
                  perTarget: [
                    {
                      targetTeam: 1,
                      targetName: "Team Alpha",
                      digits: 4,
                      rawPoints: 8,
                      points: 8,
                      capped: false,
                    },
                  ],
                  totalDigits: 4,
                  points: 6,
                  computedPoints: 8,
                  rawPoints: 8,
                  activityCapped: false,
                  ceilingCapped: true,
                  ceilingReached: false,
                  totalHp: 55,
                  earnedActivityHp: 100,
                },
                {
                  teamNumber: 3,
                  teamName: "Team Gamma",
                  targets: {},
                  legacyCount: 0,
                  simpleCount: 0,
                  perTarget: [],
                  totalDigits: 0,
                  points: 0,
                  computedPoints: 0,
                  rawPoints: 0,
                  activityCapped: false,
                  ceilingCapped: false,
                  ceilingReached: false,
                  totalHp: 20,
                  earnedActivityHp: 20,
                },
              ],
            }}
          />

          <ActivitiesHubView
            previewOnly
            currencyShort="HP"
            totalTeams={11}
            initialActivities={[
              {
                id: "shark_tank_pitch",
                name: "Shark Tank Pitch",
                sort_order: 3,
                rule_type: "ranking",
                input_mode: "ranking_podium",
                params: {
                  podium_points: [34, 24, 14],
                  participation_points: 4,
                  participation_default: "absent",
                  absence_points: 0,
                },
                min_points: 0,
                max_points: 34,
                status: "open",
                custom: false,
                hidden: false,
                hasRecords: true,
                recordedCount: 5,
                totalTeams: 11,
                screenReady: true,
              },
              {
                id: "custom_lightning01",
                name: "Lightning Pitch",
                sort_order: 6,
                rule_type: "ranking",
                input_mode: "ranking_podium",
                params: {
                  podium_points: [20, 15, 10],
                  participation_points: 5,
                  participation_default: "absent",
                  absence_points: 0,
                  action_label: "Participated",
                  custom: true,
                  created_by: "Hamza",
                  created_at: "2026-12-06T12:00:00Z",
                  hidden: false,
                },
                min_points: 0,
                max_points: 20,
                status: "open",
                custom: true,
                hidden: false,
                hasRecords: false,
                recordedCount: 0,
                totalTeams: 11,
                screenReady: true,
              },
              {
                id: "custom_bonus02",
                name: "Stage Quiz Bonus",
                sort_order: 7,
                rule_type: "capped_counter",
                input_mode: "counter",
                params: {
                  points_per_unit: 5,
                  unit_label: "completion",
                  max_units: 1,
                  cap_scope: "per_team",
                  cap_points: 5,
                  floor_points: 0,
                  targeted: false,
                  custom: true,
                  created_by: "Hamza",
                  created_at: "2026-12-06T12:05:00Z",
                  hidden: true,
                },
                min_points: 0,
                max_points: 5,
                status: "open",
                custom: true,
                hidden: true,
                hasRecords: true,
                recordedCount: 2,
                totalTeams: 11,
                screenReady: true,
              },
            ]}
          />

          <CounterTable
            previewOnly
            currencyShort="HP"
            initialSnapshot={{
              activity: {
                id: "custom_toggle_preview",
                name: "Custom Simple Points — Toggle Preview",
                rule_type: "capped_counter",
                params: {
                  points_per_unit: 5,
                  unit_label: "completion",
                  max_units: 1,
                  cap_scope: "per_team",
                  cap_points: 5,
                  floor_points: 0,
                  targeted: false,
                  custom: true,
                },
                min_points: 0,
                max_points: 5,
                status: "open",
                finished_at: null,
              },
              teams: [
                { number: 1, name: "Team Alpha" },
                { number: 2, name: "Team Beta" },
              ],
              earnedCeiling: 100,
              rows: [
                {
                  teamNumber: 1,
                  teamName: "Team Alpha",
                  targets: {},
                  legacyCount: 0,
                  simpleCount: 1,
                  perTarget: [],
                  totalDigits: 1,
                  points: 5,
                  computedPoints: 5,
                  rawPoints: 5,
                  activityCapped: false,
                  ceilingCapped: false,
                  ceilingReached: false,
                  totalHp: 25,
                  earnedActivityHp: 25,
                },
                {
                  teamNumber: 2,
                  teamName: "Team Beta",
                  targets: {},
                  legacyCount: 0,
                  simpleCount: 0,
                  perTarget: [],
                  totalDigits: 0,
                  points: 0,
                  computedPoints: 0,
                  rawPoints: 0,
                  activityCapped: false,
                  ceilingCapped: false,
                  ceilingReached: false,
                  totalHp: 12,
                  earnedActivityHp: 12,
                },
              ],
            }}
          />

          <PurchasesView
            previewOnly
            currencyShort="HP"
            initialSnapshot={{
              slotPrice: offerConfig.slotPrice,
              slotPurchasesStatus: "open",
              timePurchasesStatus: "open",
              slotDrawDone: false,
              assignedSlotsCount: 1,
              totalSlotsCount: 3,
              teams: [
                {
                  teamNumber: 1,
                  teamName: "Team Alpha",
                  balance: 62,
                  slotNumber: null,
                  slotOrigin: null,
                  extraSeconds: firstTier.addedSeconds,
                  extraTimePaid: firstTier.totalCost,
                },
                {
                  teamNumber: 2,
                  teamName: "Team Beta",
                  balance: 30,
                  slotNumber: 1,
                  slotOrigin: "purchase",
                  extraSeconds: 0,
                  extraTimePaid: 0,
                },
                {
                  teamNumber: 3,
                  teamName: "Team Gamma",
                  balance: 70,
                  slotNumber: null,
                  slotOrigin: null,
                  extraSeconds: 0,
                  extraTimePaid: 0,
                },
              ],
              slots: [
                {
                  number: 1,
                  startTime: "10:00",
                  teamNumber: 2,
                  teamName: "Team Beta",
                  origin: "purchase",
                  assignedAt: "2026-12-03T10:00:00Z",
                },
                {
                  number: 2,
                  startTime: "10:12",
                  teamNumber: null,
                  teamName: null,
                  origin: null,
                  assignedAt: null,
                },
                {
                  number: 3,
                  startTime: "10:24",
                  teamNumber: null,
                  teamName: null,
                  origin: null,
                  assignedAt: null,
                },
              ],
              tiers: offerConfig.extraTimeTiers,
            }}
          />

          <TransfersView
            previewOnly
            currencyShort="HP"
            initialSnapshot={{
              config: {
                enabled: true,
                minAmount: 1,
                digitPositions: [1, 2, 3, 4],
                requireDigitVerified: true,
              },
              teams: [
                { teamNumber: 3, teamName: "Team Charlie", balance: 62 },
                { teamNumber: 5, teamName: "Team Echo", balance: 10 },
                { teamNumber: 6, teamName: "Team Foxtrot", balance: 45 },
              ],
              transfers: [
                {
                  transferId: "preview-tr-1",
                  movementId: 101,
                  createdAt: "2026-12-03T11:05:12.000Z",
                  buyerTeam: 3,
                  buyerName: "Team Charlie",
                  sellerTeam: 5,
                  sellerName: "Team Echo",
                  amount: 20,
                  digitPosition: 2,
                  organizer: "Hamza",
                  status: "active",
                  cancelledBy: null,
                  cancelledAt: null,
                },
              ],
            }}
          />
        </div>

        {/* Access Page Header & Minimal Sign-In Card */}
        <Card>
          <CardHeader>
            <CardTitle>Access Page Layout (/)</CardTitle>
            <CardDescription>
              Centered logo-only PublicShell bar aligned on the same narrow PageContainer axis as the minimal Sign-In card, with sorted Team or Role select and text-only CTA.
            </CardDescription>
          </CardHeader>

          <div className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-border-dark)] bg-[var(--color-background)]">
            <div className="border-b border-[var(--color-border-dark)]">
              <PageContainer
                variant="narrow"
                className="flex items-center justify-center py-[var(--space-4)]"
              >
                <div className="inline-flex min-h-11 shrink-0 items-center justify-center">
                  <BrandLogo variant="textual" height={28} />
                </div>
              </PageContainer>
            </div>

            <PageContainer variant="narrow" className="py-[var(--space-6)]">
              <Card className="w-full">
                <div className="space-y-[var(--space-4)]">
                  <Select
                    label={UI_TEXT.access.roleSelectLabel}
                    placeholder={UI_TEXT.access.roleSelectPlaceholder}
                    defaultValue=""
                  >
                    <option value="1">{formatTeamLabel(1, "Team Alpha")}</option>
                    <option value="2">{formatTeamLabel(2, "Team Bravo")}</option>
                    <option value="tech">{UI_TEXT.access.technicalTeamLabel}</option>
                  </Select>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Button variant="primary" size="lg" className="w-full">
                      {UI_TEXT.access.submitButton}
                    </Button>
                    <Button variant="primary" size="lg" className="w-full" loading>
                      {UI_TEXT.access.signingIn}
                    </Button>
                  </div>
                </div>
              </Card>
            </PageContainer>
          </div>
        </Card>

        {/* First-Login Team Setup Screen */}
        <Card>
          <CardHeader>
            <CardTitle>First-Login Team Name Setup (/team/setup)</CardTitle>
            <CardDescription>
              Minimal PublicShell card where unnamed teams enter their official name (2–30 Unicode code points, dir=&quot;auto&quot;) and confirm once before reaching /team.
            </CardDescription>
          </CardHeader>

          <div className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-border-dark)] bg-[var(--color-background)]">
            <div className="border-b border-[var(--color-border-dark)]">
              <PageContainer
                variant="narrow"
                className="flex items-center justify-center py-[var(--space-4)]"
              >
                <div className="inline-flex min-h-11 shrink-0 items-center justify-center">
                  <BrandLogo variant="textual" height={28} />
                </div>
              </PageContainer>
            </div>
            <TeamSetupForm teamNumber={1} previewOnly inlinePreview />
          </div>
        </Card>

        {/* Simplified Team & Tech Shell Top Bars */}
        <Card>
          <CardHeader>
            <CardTitle>Authenticated Shell Top Bars (Desktop &amp; Narrow)</CardTitle>
            <CardDescription>
              TechShell balances logo + badge left and Organizer + Log out right (reaching evaluation strictly via the Evaluations tab); TeamShell keeps the 3-zone bar with the Evaluation CTA.
            </CardDescription>
          </CardHeader>

          <div className="space-y-6">
            <div className="space-y-2">
              <p className="text-[var(--text-xs)] font-medium uppercase tracking-[var(--tracking-label)] text-[var(--color-text-muted)]">
                Desktop — Tech Shell (balanced top bar + live Evaluations tab)
              </p>
              <div className="overflow-hidden rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)]">
                <div className="flex flex-nowrap items-center justify-between gap-[var(--space-5)] border-b border-[var(--color-border-dark)] px-[var(--space-4)] py-[var(--space-3)]">
                  <div className="flex shrink-0 items-center gap-[var(--space-3)]">
                    <BrandLogo variant="textual" height={24} />
                    <Badge
                      variant="muted"
                      className="min-h-11 shrink-0 whitespace-nowrap px-[var(--space-3)] py-0 font-normal"
                    >
                      {UI_TEXT.tech.navTitle}
                    </Badge>
                  </div>
                  <div className="flex shrink-0 items-center gap-[var(--space-4)]">
                    <div className="flex shrink-0 items-center gap-[var(--space-2)]">
                      <span className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                        {UI_TEXT.tech.organizerLabel}
                      </span>
                      <div className="w-40">
                        <Select
                          label={UI_TEXT.tech.organizerLabel}
                          hideLabel
                          defaultValue="Hamza"
                        >
                          <option value="Hamza">Hamza</option>
                          <option value="Dalila">Dalila</option>
                        </Select>
                      </div>
                    </div>
                    <Button variant="ghost" size="md">
                      <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{UI_TEXT.common.logout}</span>
                    </Button>
                  </div>
                </div>
                <div className="flex items-center gap-[var(--space-2)] overflow-x-auto bg-[var(--color-surface-dark)] px-[var(--space-4)] py-[var(--space-2)] scrollbar-thin">
                  <span className="min-h-10 shrink-0 inline-flex items-center rounded-[var(--radius-pill)] bg-[var(--color-brand-cyan)] px-[var(--space-4)] py-[var(--space-1)] text-[var(--text-xs)] font-semibold text-[var(--color-text-dark)]">
                    {UI_TEXT.tech.nav.activities}
                  </span>
                  <span className="min-h-10 shrink-0 inline-flex items-center rounded-[var(--radius-pill)] px-[var(--space-4)] py-[var(--space-1)] text-[var(--text-xs)] font-medium text-[var(--color-text-muted)]">
                    {UI_TEXT.tech.nav.purchases}
                  </span>
                  <span className="min-h-10 shrink-0 inline-flex items-center rounded-[var(--radius-pill)] px-[var(--space-4)] py-[var(--space-1)] text-[var(--text-xs)] font-medium text-[var(--color-text-muted)]">
                    {UI_TEXT.tech.nav.ranking}
                  </span>
                  <span className="min-h-10 shrink-0 inline-flex items-center gap-[var(--space-2)] whitespace-nowrap rounded-[var(--radius-pill)] px-[var(--space-4)] py-[var(--space-1)] text-[var(--text-xs)] font-medium text-[var(--color-text-muted)]">
                    <span>{UI_TEXT.tech.nav.evaluations}</span>
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-brand-cyan)]"
                    />
                    <span className="text-[var(--color-brand-cyan)]">
                      {`Open: ${formatTeamLabel(2, "Team Beta")}`}
                    </span>
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-[var(--text-xs)] font-medium uppercase tracking-[var(--tracking-label)] text-[var(--color-text-muted)]">
                Desktop — Team Shell
              </p>
              <div className="rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] px-[var(--space-4)] py-[var(--space-3)]">
                <div className="flex flex-nowrap items-center justify-between gap-[var(--space-5)]">
                  <div className="flex shrink-0 items-center gap-[var(--space-3)]">
                    <BrandLogo variant="textual" height={24} />
                    <Badge
                      variant="muted"
                      className="min-h-11 shrink-0 whitespace-nowrap px-[var(--space-3)] py-0 font-normal"
                    >
                      {formatTeamLabel(1, "Team Alpha")}
                    </Badge>
                  </div>
                  <EvaluationBar
                    href="/evaluate"
                    config={{
                      enabled: true,
                      scale: { min: 1, max: 5 },
                      justification: { min_length: 10, max_length: 500 },
                      oneSubmissionPerDevice: true,
                    }}
                    previewState={{ state: "closed" }}
                  />
                  <Button variant="ghost" size="md">
                    <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{UI_TEXT.common.logout}</span>
                  </Button>
                </div>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <p className="text-[var(--text-xs)] font-medium uppercase tracking-[var(--tracking-label)] text-[var(--color-text-muted)]">
                  Narrow (360px) — Tech Shell + Compact Menu
                </p>
                <div className="w-full max-w-[360px] rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] px-[var(--space-4)] py-[var(--space-3)] pb-56">
                  <div className="flex items-center justify-between gap-[var(--space-2)]">
                    <BrandLogo variant="textual" height={24} />
                    <HeaderMenu
                      ariaLabel="Preview tech mobile menu"
                      triggerLabel="Hamza"
                      initialOpen
                    >
                      <div className="space-y-[var(--space-3)]">
                        <Badge
                          variant="muted"
                          className="min-h-11 w-full justify-center px-[var(--space-3)] py-0 font-normal"
                        >
                          {UI_TEXT.tech.navTitle}
                        </Badge>
                        <Select
                          label={UI_TEXT.tech.organizerLabel}
                          defaultValue="Hamza"
                        >
                          <option value="Hamza">Hamza</option>
                          <option value="Dalila">Dalila</option>
                        </Select>
                        <Button variant="ghost" size="md" className="w-full">
                          <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{UI_TEXT.common.logout}</span>
                        </Button>
                      </div>
                    </HeaderMenu>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-[var(--text-xs)] font-medium uppercase tracking-[var(--tracking-label)] text-[var(--color-text-muted)]">
                  Narrow (360px) — Team Shell
                </p>
                <div className="w-full max-w-[360px] rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] px-[var(--space-4)] py-[var(--space-3)]">
                  <div className="flex items-center justify-between gap-[var(--space-2)]">
                    <BrandLogo variant="textual" height={24} />
                    <EvaluationBar
                      href="/evaluate"
                      config={{
                        enabled: true,
                        scale: { min: 1, max: 5 },
                        justification: { min_length: 10, max_length: 500 },
                        oneSubmissionPerDevice: true,
                      }}
                      previewState={{ state: "closed" }}
                    />
                    <HeaderMenu ariaLabel="Preview team mobile menu">
                      <div className="space-y-[var(--space-3)]">
                        <Badge
                          variant="muted"
                          className="min-h-11 w-full justify-center px-[var(--space-3)] py-0 font-normal"
                        >
                          {formatTeamLabel(1, "Team Alpha")}
                        </Badge>
                        <Button variant="ghost" size="md" className="w-full">
                          <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{UI_TEXT.common.logout}</span>
                        </Button>
                      </div>
                    </HeaderMenu>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </Card>

        {/* Evaluation Header Button & Dedicated /evaluate Page */}
        <Card>
          <CardHeader>
            <CardTitle>Evaluation Navigation &amp; Anonymous /evaluate Flow</CardTitle>
            <CardDescription>
              Always-clickable header Evaluation button and dedicated anonymous /evaluate states.
            </CardDescription>
          </CardHeader>

          <div className="space-y-6">
            <div className="space-y-2">
              <p className="text-[var(--text-xs)] font-medium uppercase tracking-[var(--tracking-label)] text-[var(--color-text-muted)]">
                Top Bar Button States
              </p>
              <div className="flex flex-wrap items-center gap-3 rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] p-4">
                <EvaluationBar
                  href="/evaluate"
                  config={{
                    enabled: true,
                    scale: { min: 1, max: 5 },
                    justification: { min_length: 10, max_length: 500 },
                    oneSubmissionPerDevice: true,
                  }}
                  previewState={{ state: "closed" }}
                />
                <EvaluationBar
                  href="/evaluate"
                  config={{
                    enabled: true,
                    scale: { min: 1, max: 5 },
                    justification: { min_length: 10, max_length: 500 },
                    oneSubmissionPerDevice: true,
                  }}
                  previewState={{
                    state: "open",
                    team: { number: 2, name: "Team Beta" },
                  }}
                />
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-[var(--text-xs)] font-medium uppercase tracking-[var(--tracking-label)] text-[var(--color-text-muted)]">
                Evaluate Top Bar (/evaluate — centered logo, Back, Live)
              </p>
              <div className="space-y-3 rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] p-4">
                <EvaluateTopBar connectionState="live" />
                <div className="mx-auto w-[360px] max-w-full overflow-hidden rounded-[var(--radius-control)] border border-[var(--color-border-dark)]">
                  <EvaluateTopBar connectionState="reconnecting" />
                </div>
              </div>
            </div>

            <Tabs
              items={[
                {
                  id: "eval-closed",
                  label: "Closed (/evaluate)",
                  content: (
                    <EvaluateView
                      config={{
                        enabled: true,
                        scale: { min: 1, max: 5 },
                        justification: { min_length: 10, max_length: 500 },
                        oneSubmissionPerDevice: true,
                      }}
                      previewState={{ state: "closed" }}
                    />
                  ),
                },
                {
                  id: "eval-open",
                  label: "Open Form (/evaluate)",
                  content: (
                    <EvaluateView
                      config={{
                        enabled: true,
                        scale: { min: 1, max: 5 },
                        justification: { min_length: 10, max_length: 500 },
                        oneSubmissionPerDevice: true,
                      }}
                      previewState={{
                        state: "open",
                        team: { number: 2, name: "Team Beta" },
                      }}
                    />
                  ),
                },
                {
                  id: "eval-sent",
                  label: "Sent (/evaluate)",
                  content: (
                    <EvaluateView
                      config={{
                        enabled: true,
                        scale: { min: 1, max: 5 },
                        justification: { min_length: 10, max_length: 500 },
                        oneSubmissionPerDevice: true,
                      }}
                      previewState={{
                        state: "open",
                        team: { number: 2, name: "Team Beta" },
                      }}
                      previewSent
                    />
                  ),
                },
                {
                  id: "eval-tech-tab",
                  label: "Tech Evaluate Tab & Shortcut",
                  content: (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] p-4">
                        <div className="space-y-1">
                          <p className="text-[var(--text-xs)] font-medium uppercase tracking-[var(--tracking-label)] text-[var(--color-text-muted)]">
                            Now presenting shortcut
                          </p>
                          <p className="text-[var(--text-sm)] font-semibold text-[var(--color-text-primary)]">
                            2 · Team Beta
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button variant="secondary" size="lg">
                            <Star className="h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>Rate this team</span>
                          </Button>
                          <Button variant="primary" size="lg">
                            Finish presentation
                          </Button>
                        </div>
                      </div>
                      <TechEvaluateView
                        config={{
                          enabled: true,
                          scale: { min: 1, max: 5 },
                          justification: { min_length: 10, max_length: 500 },
                          oneSubmissionPerDevice: true,
                        }}
                        previewState={{
                          state: "open",
                          team: { number: 2, name: "Team Beta" },
                        }}
                      />
                    </div>
                  ),
                },
              ]}
            />
          </div>
        </Card>

        {/* Presentation Order Wheel (previewOnly) */}
        <Card>
          <CardHeader>
            <CardTitle>Presentation Order Wheel (Stage Preview)</CardTitle>
            <CardDescription>
              Interactive previewOnly showcase of /tech/evaluations/wheel (team-name-only wheel labels, full-screen distraction-free stage, last-team Reveal without spinning, and name-only WinnerPopup).
            </CardDescription>
          </CardHeader>

          <div className="space-y-[var(--space-5)]">
            <WheelView
              previewOnly
              initialSnapshot={{
                baseDurationMinutes: offerConfig.baseDurationMinutes,
                slotPurchasesStatus: "closed",
                slotDrawDone: false,
                remainingSlotsCount: 4,
                totalSlotsCount: 5,
                remainingTeams: [
                  { teamNumber: 1, teamName: "Team Alpha" },
                  { teamNumber: 3, teamName: "Team Charlie" },
                  { teamNumber: 4, teamName: "Team Delta" },
                  { teamNumber: 5, teamName: "Team Echo" },
                ],
                slots: [
                  {
                    position: 1,
                    slotNumber: 1,
                    startTime: "10:00",
                    teamNumber: 2,
                    teamName: "Team Beta",
                    origin: "purchase",
                    extraSeconds: firstTier.addedSeconds,
                    grantedTimeLabel: formatGrantedTime(
                      offerConfig.baseDurationMinutes,
                      firstTier.addedSeconds,
                    ),
                    assignedAt: "2026-12-03T10:00:00.000Z",
                  },
                  {
                    position: 2,
                    slotNumber: 2,
                    startTime: "10:12",
                    teamNumber: null,
                    teamName: null,
                    origin: "free",
                    extraSeconds: 0,
                    grantedTimeLabel: formatGrantedTime(
                      offerConfig.baseDurationMinutes,
                      0,
                    ),
                    assignedAt: null,
                  },
                  {
                    position: 3,
                    slotNumber: 3,
                    startTime: "10:24",
                    teamNumber: null,
                    teamName: null,
                    origin: "free",
                    extraSeconds: 0,
                    grantedTimeLabel: formatGrantedTime(
                      offerConfig.baseDurationMinutes,
                      0,
                    ),
                    assignedAt: null,
                  },
                  {
                    position: 4,
                    slotNumber: 4,
                    startTime: "10:36",
                    teamNumber: null,
                    teamName: null,
                    origin: "free",
                    extraSeconds: 0,
                    grantedTimeLabel: formatGrantedTime(
                      offerConfig.baseDurationMinutes,
                      0,
                    ),
                    assignedAt: null,
                  },
                  {
                    position: 5,
                    slotNumber: 5,
                    startTime: "10:48",
                    teamNumber: null,
                    teamName: null,
                    origin: "free",
                    extraSeconds: 0,
                    grantedTimeLabel: formatGrantedTime(
                      offerConfig.baseDurationMinutes,
                      0,
                    ),
                    assignedAt: null,
                  },
                ],
              }}
            />

            <div className="space-y-[var(--space-2)]">
              <p className="text-[var(--text-xs)] font-medium uppercase tracking-[var(--tracking-label)] text-[var(--color-text-muted)]">
                Last Remaining Team (No Spin · Reveal Directly)
              </p>
              <WheelView
                previewOnly
                initialSnapshot={{
                  baseDurationMinutes: offerConfig.baseDurationMinutes,
                  slotPurchasesStatus: "closed",
                  slotDrawDone: false,
                  remainingSlotsCount: 1,
                  totalSlotsCount: 2,
                  remainingTeams: [{ teamNumber: 5, teamName: "Team Echo" }],
                  slots: [
                    {
                      position: 1,
                      slotNumber: 1,
                      startTime: "10:00",
                      teamNumber: 2,
                      teamName: "Team Beta",
                      origin: "purchase",
                      extraSeconds: 0,
                      grantedTimeLabel: formatGrantedTime(
                        offerConfig.baseDurationMinutes,
                        0,
                      ),
                      assignedAt: "2026-12-03T10:00:00.000Z",
                    },
                    {
                      position: 2,
                      slotNumber: 2,
                      startTime: "10:12",
                      teamNumber: null,
                      teamName: null,
                      origin: "free",
                      extraSeconds: 0,
                      grantedTimeLabel: formatGrantedTime(
                        offerConfig.baseDurationMinutes,
                        0,
                      ),
                      assignedAt: null,
                    },
                  ],
                }}
              />
            </div>

            <div className="space-y-[var(--space-2)]">
              <p className="text-[var(--text-xs)] font-medium uppercase tracking-[var(--tracking-label)] text-[var(--color-text-muted)]">
                Current Team Follow Button (Off · On · Disabled)
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <CurrentTeamButton
                  currentTeam={{ number: 2, name: "Team Beta" }}
                  active={false}
                />
                <CurrentTeamButton
                  currentTeam={{ number: 2, name: "Team Beta" }}
                  active
                />
                <div className="flex flex-wrap items-center gap-2">
                  <CurrentTeamButton currentTeam={null} active={false} />
                  <span className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                    No presentation in progress
                  </span>
                </div>
              </div>
              <div className="space-y-[var(--space-2)]">
                <p className="text-[var(--text-xs)] font-medium uppercase tracking-[var(--tracking-label)] text-[var(--color-text-muted)]">
                  Winner Popup (Team Name Only)
                </p>
                <WinnerPopup teamName="Team Alpha" inlinePreview />
              </div>
            </div>
          </div>
        </Card>

        {/* Tabs, Modal, ConfirmDialog, Spinner, EmptyState */}
        <Card>
          <CardHeader>
            <CardTitle>Tabs, Dialogs, Spinner & Empty State</CardTitle>
          </CardHeader>

          <Tabs
            items={[
              {
                id: "dialogs",
                label: "Dialogs, Initial Spinners & Top Progress Bar",
                content: (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-4">
                      <Button variant="primary" onClick={() => setModalOpen(true)}>
                        Open Modal
                      </Button>
                      <Button
                        variant="danger"
                        onClick={() => setConfirmOpen(true)}
                      >
                        Open Confirm Dialog
                      </Button>
                      <div className="flex items-center gap-3 rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] px-3 py-2">
                        <Spinner size="sm" />
                        <Spinner size="md" />
                        <Spinner size="lg" />
                        <span className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                          Initial load only
                        </span>
                      </div>
                    </div>
                    <div className="space-y-1.5 rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] p-3">
                      <p className="text-[var(--text-xs)] font-medium text-[var(--color-text-muted)]">
                        Top Progress Bar (all navigations & actions — 3px solid accent)
                      </p>
                      <TopProgressBar visible progress={65} fixed={false} />
                    </div>
                  </div>
                ),
              },
              {
                id: "empty",
                label: "Empty State",
                content: (
                  <EmptyState
                    icon={<Inbox className="h-7 w-7" aria-hidden="true" />}
                    title="No entries recorded yet"
                    description="Scores will appear here as soon as the technical team records an activity."
                    action={<Button variant="secondary">Refresh</Button>}
                  />
                ),
              },
            ]}
          />
        </Card>
      </PageContainer>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Sample Modal"
        description="Accessible dialog using theme surface and border tokens."
        footer={
          <Button variant="primary" onClick={() => setModalOpen(false)}>
            Done
          </Button>
        }
      >
        <p className="text-[var(--text-sm)] text-[var(--color-text-muted)]">
          Press Escape or click outside to close.
        </p>
      </Modal>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => setConfirmOpen(false)}
        variant="danger"
        title="Cancel Movement?"
        message="This marks the movement as cancelled while preserving audit history."
        confirmLabel="Confirm cancel"
      />
    </div>
  );
}
