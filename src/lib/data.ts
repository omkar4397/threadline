import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { Client, Designer, Expense, ExpenseCategory, PaymentAccount, PricingItemType, PricingProduct, Project, Task, TaskName, Vendor } from "@/lib/types";

// Every query below runs as the signed-in user, so RLS limits results to
// their own rows.

function unwrap<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

export async function loadPlanningData() {
  const supabase = await createClient();
  const [clients, projects, tasks, vendors, designers, taskNames] = await Promise.all([
    supabase.from("clients").select("*").order("created_at"),
    supabase.from("projects").select("*").order("delivery_date"),
    supabase.from("tasks").select("*").order("start_date").order("end_date"),
    supabase.from("vendors").select("*").order("name"),
    supabase.from("designers").select("*").order("name"),
    supabase.from("task_names").select("*").order("sort_order").order("name"),
  ]);
  return {
    clients: unwrap<Client[]>(clients),
    projects: unwrap<Project[]>(projects),
    tasks: unwrap<Task[]>(tasks),
    vendors: unwrap<Vendor[]>(vendors),
    designers: unwrap<Designer[]>(designers),
    taskNames: unwrap<TaskName[]>(taskNames),
  };
}

export async function loadTaskNames() {
  const supabase = await createClient();
  return unwrap<TaskName[]>(await supabase.from("task_names").select("*").order("sort_order").order("name"));
}

export async function loadExpenseCategories() {
  const supabase = await createClient();
  return unwrap<ExpenseCategory[]>(await supabase.from("expense_categories").select("*").order("is_default", { ascending: false }).order("name"));
}

export async function loadPaymentAccounts() {
  const supabase = await createClient();
  return unwrap<PaymentAccount[]>(await supabase.from("payment_accounts").select("*").order("sort_order").order("name"));
}

export async function loadPartners() {
  const supabase = await createClient();
  const [vendors, designers] = await Promise.all([
    supabase.from("vendors").select("*").order("name"),
    supabase.from("designers").select("*").order("name"),
  ]);
  return { vendors: unwrap<Vendor[]>(vendors), designers: unwrap<Designer[]>(designers) };
}

/** Tasks assigned to a vendor or designer, with everything the task panel needs. */
export async function loadAssignmentContext(column: "vendor_id" | "designer_id", id: string) {
  const supabase = await createClient();
  const [assignedResult, paymentsResult, categories] = await Promise.all([
    supabase.from("tasks").select("*").eq(column, id).order("start_date"),
    supabase.from("expenses").select("*").eq(column, id).order("spent_on", { ascending: false }),
    loadExpenseCategories(),
  ]);
  const assigned = unwrap<Task[]>(assignedResult);
  const payments = unwrap<Expense[]>(paymentsResult);
  const projectIds = [...new Set([...assigned.map((t) => t.project_id), ...payments.map((e) => e.project_id)])];
  const [projects, projectTasks, partners, taskNames] = await Promise.all([
    projectIds.length ? supabase.from("projects").select("*").in("id", projectIds) : Promise.resolve({ data: [], error: null }),
    projectIds.length ? supabase.from("tasks").select("*").in("project_id", projectIds) : Promise.resolve({ data: [], error: null }),
    loadPartners(),
    loadTaskNames(),
  ]);
  const projectRows = unwrap<Project[]>(projects);
  const clientIds = [...new Set(projectRows.map((p) => p.client_id))];
  const clients = clientIds.length ? unwrap<Client[]>(await supabase.from("clients").select("*").in("id", clientIds)) : [];
  return {
    assigned,
    payments,
    categories,
    context: {
      projects: projectRows,
      clients,
      tasks: unwrap<Task[]>(projectTasks),
      vendors: partners.vendors,
      designers: partners.designers,
      taskNames,
    },
  };
}

export async function loadPricingLists() {
  const supabase = await createClient();
  const [itemTypes, products] = await Promise.all([
    supabase.from("pricing_item_types").select("*").order("sort_order").order("name"),
    supabase.from("pricing_products").select("*").order("name"),
  ]);
  return { itemTypes: unwrap<PricingItemType[]>(itemTypes), products: unwrap<PricingProduct[]>(products) };
}
