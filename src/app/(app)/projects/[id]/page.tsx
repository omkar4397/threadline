import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadExpenseCategories, loadPartners, loadPaymentAccounts, loadPricingLists, loadTaskNames } from "@/lib/data";
import { getLatestRates } from "@/lib/fx-server";
import { ProjectDetail } from "@/components/projects/project-detail";
import { parseView } from "@/lib/activity";

export const metadata: Metadata = { title: "Project" };

export default async function ProjectPage({ params, searchParams }: PageProps<"/projects/[id]">) {
  const { id } = await params;
  const { view } = await searchParams;
  const supabase = await createClient();
  const { data: project } = await supabase.from("projects").select("*").eq("id", id).maybeSingle();
  if (!project) notFound();

  const [{ data: client }, { data: tasks }, { data: expenses }, { vendors, designers }, taskNames, categories, pricingLists, { data: pricingLines }, { data: lockedRates }, { data: namedLines }, latest, accounts] =
    await Promise.all([
      supabase.from("clients").select("*").eq("id", project.client_id).single(),
      supabase.from("tasks").select("*").eq("project_id", id).order("start_date").order("end_date"),
      supabase.from("expenses").select("*").eq("project_id", id).order("spent_on", { ascending: false }),
      loadPartners(),
      loadTaskNames(),
      loadExpenseCategories(),
      loadPricingLists(),
      supabase.from("pricing_lines").select("*").eq("project_id", id).order("created_at"),
      supabase.from("project_fx_rates").select("*").eq("project_id", id),
      supabase.from("pricing_lines").select("detail, item_type_id").not("detail", "is", null),
      getLatestRates(),
      loadPaymentAccounts(),
    ]);
  // How each payment is split across this project's quote lines.
  const lineIds = (pricingLines ?? []).map((l) => l.id);
  const { data: allocations } = lineIds.length
    ? await supabase.from("expense_allocations").select("*").in("pricing_line_id", lineIds)
    : { data: [] };
  // Names typed before (fabrics, print names…) per item type, suggested when adding a line.
  const detailNames: Record<string, string[]> = {};
  for (const l of namedLines ?? []) {
    const name = l.detail?.trim();
    if (!name || !l.item_type_id) continue;
    const list = (detailNames[l.item_type_id] ??= []);
    if (!list.includes(name)) list.push(name);
  }
  for (const list of Object.values(detailNames)) list.sort((a, b) => a.localeCompare(b));
  if (!client) notFound();

  return (
    <ProjectDetail
      project={project}
      context={{ projects: [project], clients: [client], tasks: tasks ?? [], expenses: expenses ?? [], vendors, designers, taskNames }}
      categories={categories}
      initialView={parseView(view)}
      pricing={{
        lines: pricingLines ?? [],
        itemTypes: pricingLists.itemTypes,
        products: pricingLists.products,
        lockedRates: lockedRates ?? [],
        latest: latest ? { rates: latest.rates, fetchedAt: latest.fetchedAt, stale: latest.stale } : null,
        detailNames,
        allocations: allocations ?? [],
        accounts,
      }}
    />
  );
}
