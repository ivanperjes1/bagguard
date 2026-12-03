"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Download,
  FilterX,
  Radio,
} from "lucide-react";
import XLSX from "xlsx-js-style";

import { AppShell } from "@/components/bagguard/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getCurrentProfile, getScanLogPage } from "@/lib/data-service";
import { type ScanLogPageData } from "@/lib/bagguard-types";

const SCAN_STATUSES = [
  "authorized",
  "unregistered",
  "pending_approval",
  "revoked",
  "rejected",
] as const;

type ScanStatus = (typeof SCAN_STATUSES)[number];
type ExportScope = "month" | "year";

const TABLE_HEADERS = [
  "Date",
  "Time",
  "USN",
  "Checkpoint",
  "Operator",
  "Status",
] as const;

const COL_COUNT = TABLE_HEADERS.length;

function formatLocalISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function todayISO() {
  return formatLocalISO(new Date());
}

function getDatesInMonth(year: number, month: number, maxDateISO: string): string[] {
  const lastDay = new Date(year, month, 0).getDate();
  const dates: string[] = [];
  for (let day = 1; day <= lastDay; day++) {
    const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (iso <= maxDateISO) {
      dates.push(iso);
    }
  }
  return dates;
}

function getMonthAndWeekMeta(dateISO: string) {
  const [year, month, day] = dateISO.split("-").map(Number);
  const lastDayOfMonth = new Date(year, month, 0).getDate();
  const weekNum = Math.min(5, Math.ceil(day / 7));
  const startDay = (weekNum - 1) * 7 + 1;
  const endDay = weekNum === 5 ? lastDayOfMonth : Math.min(weekNum * 7, lastDayOfMonth);

  const monthDate = new Date(year, month - 1, 1);
  const monthShort = monthDate.toLocaleDateString("en-US", { month: "short" });
  const monthLong = monthDate.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
  const pad = (n: number) => String(n).padStart(2, "0");

  return {
    monthKey: `${year}-${pad(month)}`,
    monthTabName: `${monthShort} ${year}`,
    monthLong,
    weekKey: `${year}-${pad(month)}-W${weekNum}`,
    weekTitle: `Week ${weekNum} (${monthShort} ${pad(startDay)} – ${monthShort} ${pad(endDay)})`,
  };
}

function getMonthWeeks(year: number, month: number) {
  const lastDay = new Date(year, month, 0).getDate();
  const weeks = [];
  for (let startDay = 1; startDay <= lastDay; startDay += 7) {
    const iso = `${year}-${String(month).padStart(2, "0")}-${String(startDay).padStart(2, "0")}`;
    weeks.push(getMonthAndWeekMeta(iso));
  }
  return weeks;
}

function formatTableRow(row: any): string[] {
  const created = new Date(row.createdAt || row.created_at);
  return [
    created.toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "2-digit",
    }),
    created.toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
    String(row.searchedUsn || row.searched_usn || ""),
    String(row.checkpointName || row.checkpoint_name || ""),
    String(row.operatorName || row.operator_name || ""),
    String(row.status || "").replaceAll("_", " "),
  ];
}

type StyledRowKind =
  | { type: "monthBanner" }
  | { type: "weekBanner" }
  | { type: "tableHeader" }
  | { type: "dataRow"; isEven: boolean; isLastInTable: boolean; rawStatus: string }
  | { type: "emptyRow" }
  | { type: "separatorLine" }
  | { type: "spacer" };

function setCellStyle(
  ws: XLSX.WorkSheet,
  r: number,
  c: number,
  style: Record<string, any>
) {
  const addr = XLSX.utils.encode_cell({ r, c });
  if (!ws[addr]) {
    ws[addr] = { t: "s", v: "" };
  }
  ws[addr].s = style;
}

function getStatusTextColor(rawStatus: string): string {
  switch (rawStatus) {
    case "authorized":
      return "047857";
    case "unregistered":
      return "B45309";
    case "revoked":
    case "rejected":
      return "B91C1C";
    default:
      return "1D4ED8";
  }
}

function createStyledSheet(
  months: Array<{ year: number; month: number }>,
  rowsByWeekKey: Map<string, any[]>
): XLSX.WorkSheet {
  const matrix: (string | number)[][] = [];
  const rowKinds: StyledRowKind[] = [];
  const rowHeights: Array<{ hpt: number }> = [];
  const merges: XLSX.Range[] = [];

  const pushRow = (
    cells: (string | number)[],
    kind: StyledRowKind,
    hpt: number,
    mergeAcross = false
  ) => {
    const r = matrix.length;
    const padded = [...cells];
    while (padded.length < COL_COUNT) padded.push("");
    matrix.push(padded);
    rowKinds.push(kind);
    rowHeights.push({ hpt });
    if (mergeAcross) {
      merges.push({ s: { r, c: 0 }, e: { r, c: COL_COUNT - 1 } });
    }
  };

  months.forEach(({ year, month }, monthIndex) => {
    const weeks = getMonthWeeks(year, month);
    const monthTitle = weeks[0]?.monthLong ?? `${year}-${month}`;
    const totalInMonth = weeks.reduce(
      (sum, w) => sum + (rowsByWeekKey.get(w.weekKey)?.length ?? 0),
      0
    );

    // Month banner
    pushRow(
      [`${monthTitle}   (${totalInMonth} scan${totalInMonth === 1 ? "" : "s"})`],
      { type: "monthBanner" },
      30,
      true
    );
    pushRow([], { type: "spacer" }, 10);

    weeks.forEach((w, weekIndex) => {
      const weekRows = rowsByWeekKey.get(w.weekKey) ?? [];

      // Week header
      pushRow(
        [`${w.weekTitle}  —  ${weekRows.length} scan${weekRows.length === 1 ? "" : "s"}`],
        { type: "weekBanner" },
        24,
        true
      );

      // Bold table header row: Date | Time | USN | Checkpoint | Operator | Status
      pushRow([...TABLE_HEADERS], { type: "tableHeader" }, 24);

      if (weekRows.length === 0) {
        pushRow(["No scans recorded for this week"], { type: "emptyRow" }, 22, true);
      } else {
        weekRows.forEach((row, idx) => {
          pushRow(
            formatTableRow(row),
            {
              type: "dataRow",
              isEven: idx % 2 === 1,
              isLastInTable: idx === weekRows.length - 1,
              rawStatus: String(row.status || ""),
            },
            21
          );
        });
      }

      // Line + spacing separating week tables
      const isLastWeekOfMonth = weekIndex === weeks.length - 1;
      const isLastMonth = monthIndex === months.length - 1;

      if (!isLastWeekOfMonth || !isLastMonth) {
        pushRow([], { type: "spacer" }, 10);
        pushRow([], { type: "separatorLine" }, 8, true);
        pushRow([], { type: "spacer" }, 14);
      }
    });
  });

  const ws = XLSX.utils.aoa_to_sheet(matrix);
  ws["!cols"] = [
    { wch: 16 }, // Date
    { wch: 15 }, // Time
    { wch: 20 }, // USN
    { wch: 22 }, // Checkpoint
    { wch: 24 }, // Operator
    { wch: 20 }, // Status
  ];
  ws["!rows"] = rowHeights;
  ws["!merges"] = merges;

  const thinBorder = { style: "thin", color: { rgb: "CBD5E1" } };
  const mediumBorder = { style: "medium", color: { rgb: "475569" } };
  const tableEdgeBorder = { style: "medium", color: { rgb: "64748B" } };

  rowKinds.forEach((kind, r) => {
    for (let c = 0; c < COL_COUNT; c++) {
      if (kind.type === "monthBanner") {
        setCellStyle(ws, r, c, {
          font: { name: "Calibri", sz: 13, bold: true, color: { rgb: "FFFFFF" } },
          fill: { patternType: "solid", fgColor: { rgb: "1E293B" } },
          alignment: { vertical: "center", horizontal: "left" },
          border: {
            top: mediumBorder,
            bottom: mediumBorder,
            left: c === 0 ? mediumBorder : undefined,
            right: c === COL_COUNT - 1 ? mediumBorder : undefined,
          },
        });
      } else if (kind.type === "weekBanner") {
        setCellStyle(ws, r, c, {
          font: { name: "Calibri", sz: 11, bold: true, color: { rgb: "0F172A" } },
          fill: { patternType: "solid", fgColor: { rgb: "E2E8F0" } },
          alignment: { vertical: "center", horizontal: "left" },
          border: {
            top: tableEdgeBorder,
            bottom: thinBorder,
            left: c === 0 ? tableEdgeBorder : undefined,
            right: c === COL_COUNT - 1 ? tableEdgeBorder : undefined,
          },
        });
      } else if (kind.type === "tableHeader") {
        setCellStyle(ws, r, c, {
          font: { name: "Calibri", sz: 11, bold: true, color: { rgb: "0F172A" } },
          fill: { patternType: "solid", fgColor: { rgb: "F1F5F9" } },
          alignment: {
            vertical: "center",
            horizontal: c === 5 ? "center" : "left",
          },
          border: {
            top: thinBorder,
            bottom: mediumBorder,
            left: c === 0 ? tableEdgeBorder : thinBorder,
            right: c === COL_COUNT - 1 ? tableEdgeBorder : thinBorder,
          },
        });
      } else if (kind.type === "dataRow") {
        const isStatusCol = c === 5;
        setCellStyle(ws, r, c, {
          font: {
            name: "Calibri",
            sz: 10.5,
            bold: isStatusCol || c === 2, // bold USN & Status for quick scanning
            color: {
              rgb: isStatusCol ? getStatusTextColor(kind.rawStatus) : "1E293B",
            },
          },
          fill: {
            patternType: "solid",
            fgColor: { rgb: kind.isEven ? "F8FAFC" : "FFFFFF" },
          },
          alignment: {
            vertical: "center",
            horizontal: isStatusCol ? "center" : "left",
          },
          border: {
            top: thinBorder,
            bottom: kind.isLastInTable ? tableEdgeBorder : thinBorder,
            left: c === 0 ? tableEdgeBorder : thinBorder,
            right: c === COL_COUNT - 1 ? tableEdgeBorder : thinBorder,
          },
        });
      } else if (kind.type === "emptyRow") {
        setCellStyle(ws, r, c, {
          font: { name: "Calibri", sz: 10, italic: true, color: { rgb: "64748B" } },
          fill: { patternType: "solid", fgColor: { rgb: "FFFFFF" } },
          alignment: { vertical: "center", horizontal: "center" },
          border: {
            top: thinBorder,
            bottom: tableEdgeBorder,
            left: c === 0 ? tableEdgeBorder : undefined,
            right: c === COL_COUNT - 1 ? tableEdgeBorder : undefined,
          },
        });
      } else if (kind.type === "separatorLine") {
        setCellStyle(ws, r, c, {
          border: {
            bottom: { style: "medium", color: { rgb: "94A3B8" } },
          },
        });
      }
    }
  });

  return ws;
}

export function ReportsScreen() {
  const router = useRouter();
  const [status, setStatus] = useState<ScanStatus | "">("");
  const [scanDate, setScanDate] = useState(todayISO());
  const [exportScope, setExportScope] = useState<ExportScope>("month");
  const [data, setData] = useState<ScanLogPageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const loadPage = useCallback(
    async (page: number, nextStatus = status, nextDate = scanDate) => {
      setLoading(true);
      setError(null);
      try {
        const report = await getScanLogPage({
          status: nextStatus,
          date: nextDate,
          page,
        });
        setData(report);
        setLastUpdated(new Date());
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Scan logs could not be loaded."
        );
      } finally {
        setLoading(false);
      }
    },
    [status, scanDate]
  );

  // Auth check + first load
  useEffect(() => {
    let active = true;

    const init = async () => {
      const profile = await getCurrentProfile();
      if (profile?.role !== "admin") {
        router.replace("/admin/login?next=%2Freport");
        return;
      }
      if (active) await loadPage(1);
    };

    init().catch((err: unknown) => {
      if (active) {
        setError(
          err instanceof Error ? err.message : "Scan logs could not be loaded."
        );
      }
    });

    return () => {
      active = false;
    };
  }, [router, loadPage]);

  // Live polling every 6 seconds
  useEffect(() => {
    const id = setInterval(() => {
      void loadPage(data?.page ?? 1);
    }, 6000);

    return () => clearInterval(id);
  }, [loadPage, data?.page]);

  function submitFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void loadPage(1);
  }

  async function fetchAllRowsForDate(dateISO: string, activeStatus: ScanStatus | "") {
    const rows: any[] = [];
    let page = 1;

    while (page <= 50) {
      const report = await getScanLogPage({
        status: activeStatus,
        date: dateISO,
        page,
      });

      rows.push(...report.rows);

      if (report.page * report.pageSize >= report.total || report.rows.length === 0) {
        break;
      }
      page++;
    }

    return rows;
  }

  // ---------- Export to Excel ----------
  async function handleExport() {
    setExporting(true);
    setError(null);

    try {
      const [selectedYear, selectedMonth] = scanDate.split("-").map(Number);
      const today = todayISO();

      const monthsToInclude: Array<{ year: number; month: number }> =
        exportScope === "year"
          ? Array.from({ length: 12 }, (_, i) => ({
              year: selectedYear,
              month: i + 1,
            })).filter(
              ({ year, month }) =>
                `${year}-${String(month).padStart(2, "0")}-01` <= today
            )
          : [{ year: selectedYear, month: selectedMonth }];

      const datesToFetch = monthsToInclude.flatMap(({ year, month }) =>
        getDatesInMonth(year, month, today)
      );

      const allRows: any[] = [];
      const BATCH_SIZE = 6;
      for (let i = 0; i < datesToFetch.length; i += BATCH_SIZE) {
        const batch = datesToFetch.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.all(
          batch.map((d) => fetchAllRowsForDate(d, status))
        );
        for (const rows of batchResults) {
          allRows.push(...rows);
        }
      }

      const seenIds = new Set<string>();
      const uniqueRows = allRows
        .filter((row, index) => {
          const key =
            row.id != null
              ? String(row.id)
              : `${row.createdAt || row.created_at}-${row.searchedUsn || row.searched_usn}-${index}`;
          if (seenIds.has(key)) return false;
          seenIds.add(key);
          return true;
        })
        .sort((a, b) => {
          const ta = new Date(a.createdAt || a.created_at).getTime();
          const tb = new Date(b.createdAt || b.created_at).getTime();
          return ta - tb;
        });

      const rowsByWeekKey = new Map<string, any[]>();
      for (const row of uniqueRows) {
        const created = new Date(row.createdAt || row.created_at);
        if (Number.isNaN(created.getTime())) continue;
        const meta = getMonthAndWeekMeta(formatLocalISO(created));
        const list = rowsByWeekKey.get(meta.weekKey) ?? [];
        list.push(row);
        rowsByWeekKey.set(meta.weekKey, list);
      }

      const workbook = XLSX.utils.book_new();

      if (exportScope === "year") {
        const allMonthsSheet = createStyledSheet(monthsToInclude, rowsByWeekKey);
        XLSX.utils.book_append_sheet(workbook, allMonthsSheet, "All Months");
      }

      for (const monthEntry of monthsToInclude) {
        const meta = getMonthAndWeekMeta(
          `${monthEntry.year}-${String(monthEntry.month).padStart(2, "0")}-01`
        );
        const sheet = createStyledSheet([monthEntry], rowsByWeekKey);
        XLSX.utils.book_append_sheet(workbook, sheet, meta.monthTabName);
      }

      const fileLabel =
        exportScope === "year" ? String(selectedYear) : scanDate.slice(0, 7);
      XLSX.writeFile(workbook, `Scan_Logs_${fileLabel}.xlsx`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to export scan logs."
      );
    } finally {
      setExporting(false);
    }
  }

  const totalPages = data
    ? Math.max(1, Math.ceil(data.total / data.pageSize))
    : 1;

  return (
    <AppShell active="/report" staff>
      <main className="mx-auto w-full max-w-[1440px] px-4 pb-14 pt-8 sm:px-8 sm:pt-10">
        <Link
          href="/admin"
          className="inline-flex items-center gap-2 text-xs font-semibold text-muted-foreground transition-colors ease-out hover:text-foreground"
        >
          <ArrowLeft size={14} /> Admin panel
        </Link>

        <div className="mb-7 mt-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-secondary">
              Staff · Live scans
            </p>
            <h1 className="mt-3 flex items-center gap-3 text-3xl font-bold tracking-tight sm:text-4xl">
              Scan activity
              <ClipboardList className="text-primary" size={25} />
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-6 text-muted-foreground">
              Real-time view of everyone who scanned on the selected date.
            </p>
          </div>

          <div className="flex flex-col items-end gap-2">
            <p className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-muted-foreground">
              {(data?.total ?? 0).toLocaleString("en-US")} scans
            </p>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Radio size={12} className="text-emerald-500 animate-pulse" />
              <span>
                Live
                {lastUpdated && (
                  <> · updated {lastUpdated.toLocaleTimeString()}</>
                )}
              </span>
            </div>
          </div>
        </div>

        {/* Filters + Export */}
        <form
          onSubmit={submitFilters}
          className="mb-6 grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-[200px_200px_auto_auto_180px_auto] lg:items-end"
        >
          <label className="space-y-2 text-xs font-semibold">
            Status
            <Select
              value={status || "all"}
              onValueChange={(value) =>
                setStatus(value === "all" ? "" : (value as ScanStatus))
              }
            >
              <SelectTrigger className="h-10 w-full rounded-lg bg-background px-3 text-sm font-normal">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {SCAN_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {s.replaceAll("_", " ")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>

          <label className="space-y-2 text-xs font-semibold">
            Scan date
            <Input
              type="date"
              value={scanDate}
              onChange={(e) => setScanDate(e.target.value)}
              className="h-10 rounded-lg bg-background px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </label>

          <Button
            type="submit"
            disabled={loading}
            variant="secondary"
            className="h-10 rounded-lg px-4 text-xs font-bold"
          >
            Apply filters
          </Button>

          <Button
            type="button"
            disabled={loading}
            onClick={() => {
              setStatus("");
              setScanDate(todayISO());
              void loadPage(1, "", todayISO());
            }}
            variant="outline"
            className="h-10 rounded-lg px-4 text-xs font-semibold text-muted-foreground"
          >
            <FilterX size={14} /> Reset to today
          </Button>

          <label className="space-y-2 text-xs font-semibold">
            Excel range
            <Select
              value={exportScope}
              onValueChange={(value) => setExportScope(value as ExportScope)}
            >
              <SelectTrigger className="h-10 w-full rounded-lg bg-background px-3 text-sm font-normal">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="month">Selected month</SelectItem>
                <SelectItem value="year">All months (year)</SelectItem>
              </SelectContent>
            </Select>
          </label>

          <Button
            type="button"
            disabled={exporting || loading}
            onClick={handleExport}
            variant="outline"
            className="h-10 rounded-lg px-4 text-xs font-semibold"
          >
            <Download size={14} className="mr-1.5" />
            {exporting ? "Exporting…" : "Export Excel"}
          </Button>
        </form>

        {error && (
          <p
            role="alert"
            className="mb-4 rounded-lg border border-destructive/25 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        {loading && !data ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Loading scan logs…
          </p>
        ) : data ? (
          <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-xs">
            <table className="w-full border-collapse text-sm">
              <thead className="border-b-2 border-border bg-muted/60 text-left text-xs font-bold uppercase tracking-wider text-foreground">
                <tr className="divide-x divide-border">
                  <th className="px-5 py-3.5 font-bold">Date</th>
                  <th className="px-5 py-3.5 font-bold">Time</th>
                  <th className="px-5 py-3.5 font-bold">USN</th>
                  <th className="px-5 py-3.5 font-bold">Checkpoint</th>
                  <th className="px-5 py-3.5 font-bold">Operator</th>
                  <th className="px-5 py-3.5 font-bold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-5 py-12 text-center text-muted-foreground"
                    >
                      No scans found for this date
                    </td>
                  </tr>
                ) : (
                  data.rows.map((row: any) => (
                    <tr
                      key={row.id}
                      className="divide-x divide-border transition-colors odd:bg-background even:bg-muted/20 hover:bg-muted/40"
                    >
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        {new Date(row.createdAt || row.created_at).toLocaleDateString(
                          "en-US",
                          {
                            year: "numeric",
                            month: "short",
                            day: "2-digit",
                          }
                        )}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        {new Date(row.createdAt || row.created_at).toLocaleTimeString()}
                      </td>
                      <td className="px-5 py-3.5 font-semibold">
                        {row.searchedUsn || row.searched_usn}
                      </td>
                      <td className="px-5 py-3.5">
                        {row.checkpointName || row.checkpoint_name}
                      </td>
                      <td className="px-5 py-3.5">
                        {row.operatorName || row.operator_name}
                      </td>
                      <td className="px-5 py-3.5">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                            row.status === "authorized"
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                              : row.status === "unregistered"
                              ? "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                              : row.status === "revoked" ||
                                row.status === "rejected"
                              ? "bg-red-500/15 text-red-700 dark:text-red-400"
                              : "bg-blue-500/15 text-blue-700 dark:text-blue-400"
                          }`}
                        >
                          {row.status.replaceAll("_", " ")}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : null}

        <nav
          aria-label="Scan log pages"
          className="mt-5 flex flex-wrap items-center justify-between gap-3"
        >
          <p className="text-xs text-muted-foreground">
            Page {data ? Math.min(data.page, totalPages) : 1} of {totalPages} ·{" "}
            {data?.pageSize ?? 25} records per page
          </p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              disabled={!data || data.page <= 1 || loading}
              onClick={() => data && void loadPage(data.page - 1)}
              variant="outline"
              className="h-10 rounded-lg px-3 text-xs font-semibold"
            >
              <ChevronLeft size={15} /> Previous
            </Button>
            <Button
              type="button"
              disabled={!data || data.page >= totalPages || loading}
              onClick={() => data && void loadPage(data.page + 1)}
              variant="outline"
              className="h-10 rounded-lg px-3 text-xs font-semibold"
            >
              Next <ChevronRight size={15} />
            </Button>
          </div>
        </nav>
      </main>
    </AppShell>
  );
}