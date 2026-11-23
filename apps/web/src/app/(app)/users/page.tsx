"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Plus, ShieldCheck, UserCog } from "lucide-react";
import { ROLES, type Role } from "@crm/shared/browser";
import { ds, type CreatedUser } from "@/lib/data";
import { useApp } from "@/components/providers";
import { CopyButton, Modal, PageTitle, Skeleton } from "@/components/ui";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/cn";

export default function UsersPage() {
  const t = useTranslations("users");
  const tc = useTranslations("common");
  const tr = useTranslations("roles");
  const { brands, locale, can } = useApp();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["users"], queryFn: () => ds.listUsers() });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<{ name: string; email: string; role: Role; brandIds: string[] | "all" }>({ name: "", email: "", role: "agent", brandIds: "all" });
  const [created, setCreated] = useState<CreatedUser | null>(null);
  const manage = can("users.manage");

  async function submit() {
    const u = await ds.createUser(form);
    setCreated(u);
    setOpen(false);
    setForm({ name: "", email: "", role: "agent", brandIds: "all" });
    qc.invalidateQueries({ queryKey: ["users"] });
  }
  async function changeRole(id: string, role: Role) {
    await ds.updateUser(id, { role });
    qc.invalidateQueries({ queryKey: ["users"] });
  }
  const toggleBrand = (id: string) => {
    const cur = form.brandIds === "all" ? [] : form.brandIds;
    setForm({ ...form, brandIds: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] });
  };

  return (
    <div>
      <PageTitle
        title={t("titleA")}
        accent={t("titleB")}
        subtitle={t("subtitle")}
        actions={
          <button className="btn-primary" data-tour="user-new" onClick={() => setOpen(true)} disabled={!manage}>
            <Plus size={15} /> {t("add")}
          </button>
        }
      />
      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {ROLES.map((r) => (
          <div key={r} className="card flex items-start gap-3 p-4">
            <ShieldCheck size={18} className="mt-0.5 shrink-0 text-accent" />
            <div>
              <div className="text-sm font-semibold">{tr(r)}</div>
              <div className="text-xs text-muted">{t(`roleDesc.${r}`)}</div>
            </div>
          </div>
        ))}
      </div>
      <div className="card overflow-x-auto" data-tour="user-list">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="px-5 py-3 font-medium">{t("name")}</th>
              <th className="px-2 py-3 font-medium">{t("role")}</th>
              <th className="px-2 py-3 font-medium">{t("brands")}</th>
              <th className="px-5 py-3 font-medium">{t("lastLogin")}</th>
            </tr>
          </thead>
          <tbody>
            {q.isLoading && (
              <tr>
                <td colSpan={4} className="p-5">
                  <Skeleton className="h-10" />
                </td>
              </tr>
            )}
            {q.data?.map((u) => (
              <tr key={u.id} className="border-b border-line/40">
                <td className="px-5 py-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-panel2 text-xs font-bold">{u.name.slice(0, 1)}</div>
                    <div>
                      <div className="font-medium">{u.name}</div>
                      <div className="text-[11px] text-muted">{u.email}</div>
                    </div>
                  </div>
                </td>
                <td className="px-2 py-3">
                  {u.role === "owner" || !manage ? (
                    <span className={cn("pill", u.role === "owner" ? "bg-accent/15 text-accent" : "bg-white/5 text-[#d4d4da]")}>{tr(u.role)}</span>
                  ) : (
                    <select className="input w-auto py-1 text-xs" value={u.role} onChange={(e) => changeRole(u.id, e.target.value as Role)}>
                      {ROLES.filter((r) => r !== "owner").map((r) => (
                        <option key={r} value={r}>
                          {tr(r)}
                        </option>
                      ))}
                    </select>
                  )}
                </td>
                <td className="px-2 py-3 text-xs text-muted">{u.brandIds === "all" ? tc("allBrands") : u.brandIds.map((id) => brands.find((b) => b.id === id)?.name ?? id).join(", ")}</td>
                <td className="px-5 py-3 text-xs text-muted">{u.lastLoginAt ? dateTime(u.lastLoginAt, locale) : tc("never")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title={t("add")}>
        <div className="space-y-3">
          <div>
            <label className="label">{t("name")}</label>
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <label className="label">{t("email")}</label>
            <input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div>
            <label className="label">{t("role")}</label>
            <select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
              {ROLES.filter((r) => r !== "owner").map((r) => (
                <option key={r} value={r}>
                  {tr(r)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">{t("brands")}</label>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={cn("chip", form.brandIds === "all" && "border-accent text-white")} onClick={() => setForm({ ...form, brandIds: "all" })}>
                {tc("allBrands")}
              </button>
              {brands.map((b) => (
                <button key={b.id} type="button" className={cn("chip", form.brandIds !== "all" && form.brandIds.includes(b.id) && "border-accent text-white")} onClick={() => toggleBrand(b.id)}>
                  {b.name}
                </button>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button className="btn-ghost" onClick={() => setOpen(false)}>
              {tc("cancel")}
            </button>
            <button className="btn-primary" onClick={submit} disabled={!form.name || !form.email.includes("@")}>
              <UserCog size={14} /> {tc("create")}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={!!created} onClose={() => setCreated(null)} title={t("created")}>
        {created && (
          <div className="space-y-3 text-sm">
            <p className="text-muted">{t("tempPasswordHelp", { email: created.email })}</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded-xl border border-accent/50 bg-black px-3 py-2 font-mono text-accent">{created.tempPassword}</code>
              <CopyButton text={created.tempPassword} />
            </div>
            <div className="flex justify-end">
              <button className="btn-primary" onClick={() => setCreated(null)}>
                {tc("close")}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
