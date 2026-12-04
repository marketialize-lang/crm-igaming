"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FileSpreadsheet, ImagePlus, LoaderCircle, Sparkles, Upload } from "lucide-react";
import { ds, type SpreadsheetReport, type SpreadsheetSuggestion, type SpreadsheetMappingRule } from "@/lib/data";
import { aiAnalysesApi } from "@/lib/data/ai";
import { useApp } from "./providers";

const reports: SpreadsheetReport[] = ["players", "deposits", "withdrawals", "bets_ggr", "bonuses", "payment_transactions"];

function readBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function SpreadsheetConnector({ brandId }: { brandId: string }) {
  const t = useTranslations("integrations.spreadsheet");
  const { locale, user, can } = useApp();
  const qc = useQueryClient();
  const [reportType, setReportType] = useState<SpreadsheetReport>("players");
  const [file, setFile] = useState<File | null>(null);
  const [data, setData] = useState<string>("");
  const [suggestion, setSuggestion] = useState<SpreadsheetSuggestion | null>(null);
  const [rules, setRules] = useState<SpreadsheetMappingRule[]>([]);
  const [scheduleUrl, setScheduleUrl] = useState("");
  const [scheduleInterval, setScheduleInterval] = useState(60);
  const [result, setResult] = useState<{ accepted: number; duplicate: number; rejected: number; rejectedRows: { row: number; reason: string | null }[] } | null>(null);
  const saved = useQuery({ queryKey: ["spreadsheet-mappings", brandId], queryFn: () => ds.getSpreadsheetMappings(brandId) });
  const schedules = useQuery({ queryKey: ["spreadsheet-schedules", brandId], queryFn: () => ds.getSpreadsheetSchedules(brandId), enabled: can("settings.manage") });
  const agents = useQuery({ queryKey: ["setup-assistance-agents", brandId], queryFn: () => aiAnalysesApi.choices(brandId, "setup_assistance"), enabled: (user.role === "owner" || user.role === "admin") && can("settings.manage") });
  const [agentId, setAgentId] = useState("");
  const suggest = useMutation({ mutationFn: async () => {
    if (!file) throw new Error("file");
    const contentBase64 = await readBase64(file);
    setData(contentBase64);
    return ds.suggestSpreadsheetMapping(brandId, { reportType, filename: file.name, contentBase64, language: locale, ...(agentId ? { agentId } : {}) });
  }, onSuccess: (value) => { setSuggestion(value); setRules(value.rules); setResult(null); } });
  const saveAndImport = useMutation({ mutationFn: async () => {
    if (!file || !suggestion || !data) throw new Error("preview");
    await ds.saveSpreadsheetMapping(brandId, { reportType, rules, sourceHeaders: suggestion.headers });
    return ds.importSpreadsheet(brandId, { reportType, filename: file.name, contentBase64: data, rules, confirm: true });
  }, onSuccess: (value) => { setResult(value); qc.invalidateQueries({ queryKey: ["spreadsheet-mappings", brandId] }); qc.invalidateQueries({ queryKey: ["integration-validation", brandId] }); qc.invalidateQueries({ queryKey: ["events", brandId] }); } });
  const saveSchedule = useMutation({ mutationFn: async () => {
    if (!file || !suggestion || !scheduleUrl.trim()) throw new Error("schedule");
    await ds.saveSpreadsheetMapping(brandId, { reportType, rules, sourceHeaders: suggestion.headers });
    return ds.createSpreadsheetSchedule(brandId, { reportType, filename: file.name, url: scheduleUrl.trim(), rules, intervalSeconds: scheduleInterval });
  }, onSuccess: () => { setScheduleUrl(""); qc.invalidateQueries({ queryKey: ["spreadsheet-schedules", brandId] }); qc.invalidateQueries({ queryKey: ["spreadsheet-mappings", brandId] }); } });
  const removeSchedule = useMutation({ mutationFn: (id: string) => ds.deleteSpreadsheetSchedule(brandId, id), onSuccess: () => qc.invalidateQueries({ queryKey: ["spreadsheet-schedules", brandId] }) });
  const fields = suggestion?.fields ?? [];
  const mapped = (from: string) => rules.find((rule) => rule.from === from)?.to ?? "";
  const chooseField = (from: string, to: string) => setRules((previous) => [...previous.filter((rule) => rule.from !== from && (!to || rule.to !== to)), ...(to ? [{ from, to }] : [])]);

  return <section className="card space-y-4 p-5" data-tour="spreadsheet-import">
    <div className="flex items-center gap-2"><FileSpreadsheet className="text-accent" size={18} /><h2 className="font-display text-2xl">{t("title")}</h2></div>
    <p className="text-sm text-muted">{t("description")}</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="space-y-1"><span className="label">{t("report")}</span><select className="input" value={reportType} onChange={(event) => { setReportType(event.target.value as SpreadsheetReport); setSuggestion(null); setResult(null); }}>
        {reports.map((report) => <option key={report} value={report}>{t(report)}</option>)}
      </select></label>
      <label className="space-y-1"><span className="label">{t("file")}</span><input className="input" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setSuggestion(null); setResult(null); }} /></label>
    </div>
    {agents.data?.length ? <label className="block space-y-1"><span className="label">{t("aiAgent")}</span><select className="input" value={agentId} onChange={(event) => setAgentId(event.target.value)}><option value="">{t("manualFallback")}</option>{agents.data.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label> : null}
    <p className="text-xs text-muted">{saved.data?.mappings.some((m) => m.reportType === reportType) ? t("mappingSaved") : t("firstMapping")} {t("privacy")}</p>
    <button className="btn-primary" disabled={!file || suggest.isPending || !can("settings.manage")} onClick={() => suggest.mutate()}>
      {suggest.isPending ? <LoaderCircle size={14} className="animate-spin" /> : <Sparkles size={14} />} {t("analyze")}
    </button>
    {suggest.error && <p role="alert" className="text-sm text-red-300">{t("readError")}</p>}
    {suggestion && <div className="space-y-3" aria-live="polite">
      <p className="text-xs text-muted">{suggestion.mappingReused ? t("reused", { n: suggestion.rowCount }) : suggestion.aiUsed ? t("aiSuggested", { n: suggestion.rowCount }) : t("manualSuggested", { n: suggestion.rowCount })}</p>
      <div className="max-h-64 overflow-auto rounded-xl border border-line">
        <table className="w-full min-w-max text-left text-xs"><thead className="bg-panel2"><tr>{suggestion.headers.map((header) => <th key={header} className="px-3 py-2">{header}</th>)}</tr></thead><tbody>
          {suggestion.preview.slice(0, 5).map((row, index) => <tr key={index} className="border-t border-line">{suggestion.headers.map((header) => <td key={header} className="max-w-48 truncate px-3 py-2">{String(row[header] ?? "—")}</td>)}</tr>)}
        </tbody></table>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">{suggestion.headers.map((header) => <label key={header} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 text-xs"><span className="truncate" title={header}>{header}</span><select aria-label={t("mapColumn", { header })} className="input py-1.5 text-xs" value={mapped(header)} onChange={(event) => chooseField(header, event.target.value)}><option value="">{t("ignore")}</option>{fields.map((field) => <option key={field} value={field}>{field}</option>)}</select></label>)}</div>
      <button className="btn-primary" disabled={saveAndImport.isPending || !can("settings.manage")} onClick={() => saveAndImport.mutate()}>{saveAndImport.isPending ? <LoaderCircle size={14} className="animate-spin" /> : <Upload size={14} />} {t("confirmImport")}</button>
    </div>}
    {saveAndImport.error && <p role="alert" className="text-sm text-red-300">{t("importError")}</p>}
    {result && <div className="space-y-2 rounded-xl border border-line bg-panel2 p-3 text-sm"><p>{t("result", { accepted: result.accepted, duplicate: result.duplicate, rejected: result.rejected })}</p>{result.rejectedRows.length > 0 && <details><summary className="cursor-pointer text-xs text-amber-200">{t("rejectedRows")}</summary><ul className="mt-2 space-y-1 text-xs text-muted">{result.rejectedRows.slice(0, 10).map((row) => <li key={row.row}>{t("rowIssue", { row: row.row, reason: row.reason ?? "" })}</li>)}</ul></details>}</div>}
    <details className="rounded-lg border border-line p-3"><summary className="cursor-pointer text-sm font-medium">{t("scheduleTitle")}</summary><div className="mt-3 space-y-3">
      <p className="text-xs text-muted">{t("scheduleDescription")}</p>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]"><label className="space-y-1"><span className="label">{t("scheduleUrl")}</span><input className="input" type="url" value={scheduleUrl} onChange={(e) => setScheduleUrl(e.target.value)} placeholder="https://exports.example/report.csv" /></label><label className="space-y-1"><span className="label">{t("scheduleFrequency")}</span><select className="input" value={scheduleInterval} onChange={(e) => setScheduleInterval(Number(e.target.value))}><option value={60}>{t("everyMinute")}</option><option value={300}>{t("everyFiveMinutes")}</option><option value={3600}>{t("everyHour")}</option><option value={86400}>{t("everyDay")}</option></select></label></div>
      <button className="btn-secondary" disabled={!file || !suggestion || !scheduleUrl.trim() || saveSchedule.isPending} onClick={() => saveSchedule.mutate()}>{t("createSchedule")}</button>
      {saveSchedule.error && <p role="alert" className="text-xs text-red-300">{t("scheduleError")}</p>}
      {schedules.data?.schedules.length ? <ul className="space-y-2">{schedules.data.schedules.map((schedule) => <li key={schedule.id} className="space-y-1 rounded bg-panel2 p-2 text-xs"><div className="flex flex-wrap items-center justify-between gap-2"><span>{schedule.filename} · {t(schedule.lastStatus === "ok" ? "scheduleOk" : schedule.lastStatus === "failed" ? "scheduleFailed" : "schedulePending")}</span><button className="text-red-300 underline" onClick={() => removeSchedule.mutate(schedule.id)}>{t("deleteSchedule")}</button></div>{schedule.lastStatus === "ok" && <p className="text-muted">{t("scheduleRows", { accepted: schedule.lastResult.accepted, duplicate: schedule.lastResult.duplicate, rejected: schedule.lastResult.rejected })}</p>}{schedule.lastResult.rejectedRows.length > 0 && <details><summary className="cursor-pointer text-amber-200">{t("scheduledRejected", { n: schedule.lastResult.rejected })}</summary><ul className="mt-1 space-y-1 text-muted">{schedule.lastResult.rejectedRows.slice(0, 10).map((row) => <li key={row.row}>{t("rowIssue", row)}</li>)}</ul></details>}</li>)}</ul> : null}
    </div></details>
  </section>;
}

export function ScreenGuide({ brandId }: { brandId: string }) {
  const t = useTranslations("integrations.screenGuide");
  const { user, locale, can } = useApp();
  const [file, setFile] = useState<File | null>(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<{ summary: string; nextSteps: string[] } | null>(null);
  const agents = useQuery({ queryKey: ["setup-assistance-agents", brandId], queryFn: () => aiAnalysesApi.choices(brandId, "setup_assistance"), enabled: (user.role === "owner" || user.role === "admin") && can("settings.manage") });
  const [agentId, setAgentId] = useState("");
  const ask = useMutation({ mutationFn: async () => {
    if (!file || !agentId) throw new Error("screen");
    const imageBase64 = await readBase64(file);
    return aiAnalysesApi.setupScreen(agentId, { brandId, language: locale, question, imageBase64 });
  }, onSuccess: setAnswer });
  if (user.role !== "owner" && user.role !== "admin") return null;
  return <section className="card space-y-3 p-5">
    <div className="flex items-center gap-2"><ImagePlus size={17} className="text-accent" /><h2 className="font-display text-xl">{t("title")}</h2></div>
    <p className="text-sm text-muted">{t("description")}</p>
    <p className="rounded-lg border border-yellow-500/30 bg-yellow-500/10 p-3 text-xs text-yellow-100">{t("privacy")}</p>
    <div className="grid gap-3 sm:grid-cols-2"><label className="space-y-1"><span className="label">{t("agent")}</span><select className="input" value={agentId} onChange={(event) => setAgentId(event.target.value)}><option value="">{t("chooseAgent")}</option>{agents.data?.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label><label className="space-y-1"><span className="label">{t("image")}</span><input className="input" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label></div>
    <textarea className="input min-h-20" value={question} maxLength={500} onChange={(event) => setQuestion(event.target.value)} placeholder={t("question")} />
    <button className="btn-primary" onClick={() => ask.mutate()} disabled={!file || !agentId || question.trim().length < 3 || ask.isPending}><Sparkles size={14} /> {ask.isPending ? t("asking") : t("ask")}</button>
    {ask.error && <p role="alert" className="text-sm text-red-300">{t("error")}</p>}
    {answer && <div className="rounded-xl border border-line bg-panel2 p-4 text-sm"><p>{answer.summary}</p><ol className="mt-2 list-decimal space-y-1 pl-5">{answer.nextSteps.map((step, index) => <li key={index}>{step}</li>)}</ol></div>}
  </section>;
}
