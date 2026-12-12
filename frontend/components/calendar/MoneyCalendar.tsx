"use client";

// The calendar of what happens to money: what comes in (a salary, a reward tranche) and what
// goes out (a month of payroll, a drop's unlock), on the date the contract opens it. Two views
// of the same events: the agenda, what is coming next by date, and the month, a grid to look
// further ahead or back. A day of the grid opens its events below it.
//
// Amounts are per asset and never added across assets: ADA and a stablecoin have no honest
// sum. Dates are UTC like the contract's, so the grid is built from `YYYY-MM-DD` strings.

import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  List,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useClock } from "@/hooks/use-clock";
import type { AssetFormat } from "@/lib/assets";
import {
  agenda,
  type CalendarEvent,
  dayText,
  eventsByDate,
  inMonth,
  monthGrid,
  monthOf,
  monthText,
  relativeDay,
  shiftMonth,
  totals,
  WEEKDAYS,
} from "@/lib/calendar";
import { errorMessage } from "@/lib/errors";
import { todayUtc } from "@/lib/payroll";
import { cn } from "@/lib/utils";

export type CalendarView = "agenda" | "month";

/** One option of the view switch: the chosen one lifts out of the track. */
const SEGMENT =
  "h-7 text-muted-foreground hover:bg-transparent data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-sm";

const KIND_LABEL: Record<CalendarEvent["kind"], string> = {
  salary: "Salary",
  reward: "Reward",
  payroll: "Payroll",
  drop: "Reward drop",
};

export function MoneyCalendar({
  events,
  isPending,
  error,
  title = "Calendar",
  description,
  empty,
  defaultView = "agenda",
}: {
  events: readonly CalendarEvent[];
  isPending: boolean;
  /** The first load failed: shown instead of the calendar. */
  error?: unknown;
  title?: string;
  description?: string;
  /** What to say when there is nothing at all. */
  empty: string;
  defaultView?: CalendarView;
}) {
  const now = useClock(true, 60_000);
  const today = todayUtc(now);
  const [view, setView] = useState<CalendarView>(defaultView);
  const format = useAssetFormat(events.map((event) => event.unit));

  return (
    <Section>
      <SectionHeader
        icon={CalendarDays}
        title={title}
        description={description}
        action={
          <ToggleGroup
            type="single"
            size="sm"
            spacing={0}
            className="rounded-3xl bg-muted p-0.5"
            value={view}
            aria-label="Calendar view"
            onValueChange={(value) => {
              if (value) setView(value as CalendarView);
            }}
          >
            <ToggleGroupItem value="agenda" aria-label="Agenda" className={SEGMENT}>
              <List data-icon="inline-start" aria-hidden="true" />
              Agenda
            </ToggleGroupItem>
            <ToggleGroupItem value="month" aria-label="Month" className={SEGMENT}>
              <CalendarDays data-icon="inline-start" aria-hidden="true" />
              Month
            </ToggleGroupItem>
          </ToggleGroup>
        }
      />
      {isPending ? (
        <SectionPanel className="space-y-3 p-4">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-2/3" />
        </SectionPanel>
      ) : error ? (
        <SectionPanel>
          <p role="alert" className="px-3.5 py-6 text-center text-sm text-pretty text-destructive">
            {errorMessage(error)}
          </p>
        </SectionPanel>
      ) : view === "agenda" ? (
        <AgendaView events={events} today={today} format={format} empty={empty} />
      ) : (
        <MonthView events={events} today={today} format={format} />
      )}
    </Section>
  );
}

// ------------------------------------------------------------------ agenda

function AgendaView({
  events,
  today,
  format,
  empty,
}: {
  events: readonly CalendarEvent[];
  today: string;
  format: AssetFormat;
  empty: string;
}) {
  const [limit, setLimit] = useState(6);
  const { waiting, days, more } = agenda(events, today, limit);

  if (waiting.length === 0 && days.length === 0) {
    return (
      <SectionPanel>
        <p className="px-3.5 py-6 text-center text-sm text-pretty text-muted-foreground">
          {events.length > 0 ? "Nothing coming up. Switch to the month to look back." : empty}
        </p>
      </SectionPanel>
    );
  }

  return (
    <SectionPanel>
      {waiting.length > 0 ? (
        <DayBlock label="Waiting for you" hint="Already open, not claimed yet">
          {waiting.map((event) => (
            <EventRow key={event.id} event={event} format={format} showDate />
          ))}
        </DayBlock>
      ) : null}
      {days.map((day) => (
        <DayBlock
          key={day.date}
          label={dayText(day.date)}
          hint={relativeDay(day.date, today)}
          today={day.date === today}
        >
          {day.events.map((event) => (
            <EventRow key={event.id} event={event} format={format} />
          ))}
        </DayBlock>
      ))}
      {more > 0 ? (
        <button
          type="button"
          onClick={() => setLimit((value) => value + 6)}
          className="w-full px-3.5 py-2.5 text-center text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
        >
          Show {Math.min(more, 6)} more {Math.min(more, 6) === 1 ? "date" : "dates"}
        </button>
      ) : null}
    </SectionPanel>
  );
}

function DayBlock({
  label,
  hint,
  today = false,
  children,
}: {
  label: string;
  hint: string;
  today?: boolean;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center gap-2 bg-muted/35 px-3.5 py-1.5 text-xs">
        <span className={cn("font-semibold", today && "text-primary")}>{label}</span>
        <span className="text-muted-foreground">{hint}</span>
      </div>
      <div className="divide-y divide-border/60">{children}</div>
    </div>
  );
}

function EventRow({
  event,
  format,
  showDate = false,
}: {
  event: CalendarEvent;
  format: AssetFormat;
  showDate?: boolean;
}) {
  const incoming = event.direction === "in";
  const Icon = incoming ? ArrowDownLeft : ArrowUpRight;
  return (
    <SectionRow href={event.href} className={cn(event.settled && "opacity-60")}>
      <span
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-full",
          incoming ? "bg-primary/10 text-primary" : "bg-lime/50 text-evergreen",
        )}
      >
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate text-sm font-medium">{event.title}</span>
          {event.title !== KIND_LABEL[event.kind] ? (
            <Badge variant="outline" className="text-muted-foreground">
              {KIND_LABEL[event.kind]}
            </Badge>
          ) : null}
          {event.actionable ? <Badge>Claim now</Badge> : null}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {[showDate ? dayText(event.date) : null, event.detail, event.status]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </span>
      <Amount event={event} format={format} className="text-sm" />
    </SectionRow>
  );
}

function Amount({
  event,
  format,
  className,
}: {
  event: CalendarEvent;
  format: AssetFormat;
  className?: string;
}) {
  const incoming = event.direction === "in";
  return (
    <span
      className={cn(
        "shrink-0 font-medium tabular-nums",
        incoming ? "text-primary" : "text-foreground",
        className,
      )}
    >
      <span className="sr-only">{incoming ? "Receive" : "Pay"} </span>
      {event.quantity === null
        ? "…"
        : `${incoming ? "+" : "−"}${format.amount({ unit: event.unit, quantity: event.quantity })}`}
    </span>
  );
}

// ------------------------------------------------------------------ month

function MonthView({
  events,
  today,
  format,
}: {
  events: readonly CalendarEvent[];
  today: string;
  format: AssetFormat;
}) {
  const [month, setMonth] = useState(() => monthOf(today));
  const [selected, setSelected] = useState<string | null>(null);
  const byDate = eventsByDate(events);
  const monthEvents = inMonth(events, month);
  const sum = totals(monthEvents);
  const weeks = monthGrid(month);

  function go(next: string) {
    setMonth(next);
    setSelected(null);
  }

  const shown = selected ? (byDate.get(selected) ?? []) : null;

  return (
    <SectionPanel divided={false}>
      <div className="flex flex-wrap items-center gap-2 border-b border-border/60 px-2.5 py-2">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Previous month"
          onClick={() => go(shiftMonth(month, -1))}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <h3 className="min-w-32 text-center text-sm font-semibold capitalize" aria-live="polite">
          {monthText(month)}
        </h3>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Next month"
          onClick={() => go(shiftMonth(month, 1))}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
        {month !== monthOf(today) ? (
          <Button variant="outline" size="sm" onClick={() => go(monthOf(today))}>
            Today
          </Button>
        ) : null}
        <MonthTotals sum={sum} format={format} />
      </div>

      <div className="p-2">
        <div aria-hidden="true" className="grid grid-cols-7 pb-1">
          {WEEKDAYS.map((day) => (
            <span
              key={day}
              className="text-center text-[0.7rem] font-medium tracking-wide text-muted-foreground uppercase"
            >
              {day}
            </span>
          ))}
        </div>
        <div className="grid gap-1">
          {weeks.map((week) => (
            <div key={week[0]} className="grid grid-cols-7 gap-1">
              {week.map((date) => (
                <DayCell
                  key={date}
                  date={date}
                  events={byDate.get(date) ?? []}
                  outside={monthOf(date) !== month}
                  today={date === today}
                  selected={date === selected}
                  onSelect={() => setSelected(date === selected ? null : date)}
                />
              ))}
            </div>
          ))}
        </div>
      </div>

      <div className="border-t border-border/60">
        {shown ? (
          <DayBlock
            label={dayText(selected as string)}
            hint={relativeDay(selected as string, today)}
          >
            {shown.length > 0 ? (
              shown.map((event) => <EventRow key={event.id} event={event} format={format} />)
            ) : (
              <p className="px-3.5 py-4 text-center text-sm text-muted-foreground">
                Nothing on this day.
              </p>
            )}
          </DayBlock>
        ) : monthEvents.length > 0 ? (
          <DayBlock label={monthText(month)} hint="Pick a day to see only its events">
            {monthEvents.map((event) => (
              <EventRow key={event.id} event={event} format={format} showDate />
            ))}
          </DayBlock>
        ) : (
          <p className="px-3.5 py-4 text-center text-sm text-muted-foreground">
            Nothing in {monthText(month)}.
          </p>
        )}
      </div>
    </SectionPanel>
  );
}

function MonthTotals({ sum, format }: { sum: ReturnType<typeof totals>; format: AssetFormat }) {
  if (sum.in.length === 0 && sum.out.length === 0) return null;
  return (
    <div className="ml-auto flex flex-wrap justify-end gap-x-3 gap-y-0.5 text-xs tabular-nums">
      {sum.in.map((one) => (
        <span key={`in:${one.unit}`} className="font-medium text-primary">
          In +{format.amount(one)}
        </span>
      ))}
      {sum.out.map((one) => (
        <span key={`out:${one.unit}`} className="font-medium text-foreground">
          Out −{format.amount(one)}
        </span>
      ))}
    </div>
  );
}

function DayCell({
  date,
  events,
  outside,
  today,
  selected,
  onSelect,
}: {
  date: string;
  events: readonly CalendarEvent[];
  outside: boolean;
  today: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const shown = events.slice(0, 2);
  const rest = events.length - shown.length;
  const day = Number(date.slice(8, 10));
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={`${dayText(date)}${events.length ? `, ${events.length} ${events.length === 1 ? "event" : "events"}` : ""}`}
      onClick={onSelect}
      className={cn(
        "flex min-h-14 flex-col items-stretch gap-1 rounded-xl border border-transparent p-1 text-left transition-colors sm:min-h-20 sm:p-1.5",
        "hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        events.length > 0 && "bg-muted/25",
        selected && "border-primary/40 bg-accent hover:bg-accent",
        outside && "opacity-45",
      )}
    >
      <span
        className={cn(
          "grid size-6 place-items-center self-start rounded-full text-xs tabular-nums",
          today ? "bg-primary font-semibold text-primary-foreground" : "text-foreground",
        )}
      >
        {day}
      </span>
      {/* Small screens: one dot per event. Wider: the event's name, coloured by direction. */}
      <span className="flex flex-wrap gap-0.5 sm:hidden">
        {events.slice(0, 4).map((event) => (
          <span
            key={event.id}
            className={cn(
              "size-1.5 rounded-full",
              event.direction === "in" ? "bg-primary" : "bg-evergreen/60 dark:bg-lime",
              event.settled && "opacity-50",
            )}
          />
        ))}
      </span>
      <span className="hidden min-w-0 flex-col gap-0.5 sm:flex">
        {shown.map((event) => (
          <span
            key={event.id}
            className={cn(
              "flex min-w-0 items-center gap-1 rounded-md px-1 py-0.5 text-[0.68rem] leading-tight",
              event.direction === "in" ? "bg-primary/10 text-primary" : "bg-lime/50 text-evergreen",
              event.settled && "opacity-60",
            )}
          >
            <span aria-hidden="true">{event.direction === "in" ? "↓" : "↑"}</span>
            <span className="truncate">{event.title}</span>
          </span>
        ))}
        {rest > 0 ? (
          <span className="px-1 text-[0.68rem] text-muted-foreground">+{rest} more</span>
        ) : null}
      </span>
    </button>
  );
}
