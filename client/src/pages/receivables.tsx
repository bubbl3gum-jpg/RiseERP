import { useState, useMemo, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useStoreAuth } from "@/hooks/useStoreAuth";
import { useSidebar } from "@/hooks/useSidebar";
import { Sidebar } from "@/components/sidebar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { openPrintWindow } from "@/lib/printWindow";
import { format } from "date-fns";
import { FileText, DollarSign, TrendingDown, Building2, Download, Printer, ChevronDown, ChevronUp, CalendarDays, Eye, CheckCircle, Calendar, ArrowLeft, Loader2 } from "lucide-react";

const RECEIVABLES_PRINT_STYLES = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 11px; color: #1a1a1a; padding: 20px; }
  .header { text-align: center; margin-bottom: 24px; border-bottom: 2px solid #333; padding-bottom: 12px; }
  .header h1 { font-size: 18px; font-weight: 700; margin-bottom: 4px; }
  .header h2 { font-size: 14px; color: #c0392b; margin-bottom: 8px; }
  .meta { display: flex; justify-content: space-between; font-size: 11px; margin-bottom: 4px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
  th { background: #f8f9fa; border: 1px solid #dee2e6; padding: 6px 8px; text-align: left; font-weight: 600; font-size: 10px; text-transform: uppercase; }
  td { border: 1px solid #dee2e6; padding: 5px 8px; font-size: 10.5px; }
  .right { text-align: right; }
  .bold { font-weight: 700; }
  .footer { margin-top: 24px; display: flex; justify-content: space-between; }
  .footer .sig { text-align: center; width: 30%; }
  .footer .sig .line { border-top: 1px solid #333; margin-top: 60px; padding-top: 4px; }
  .summary-row { background: #f8f9fa; font-weight: 600; }
  .debit { color: #1a1a1a; }
  .credit { color: #c0392b; }
  .sale-row { }
  .payment-row { background: #fef9e7; }
  @media print { body { padding: 10px; } }
`;

interface CustomerSummary {
  customer: string;
  marginPercent: number;
  additionalFeePercent: number;
  stores: { kodeGudang: string; namaGudang: string; months: Record<string, number>; total: number }[];
  total: number;
  marginAmount: number;
  additionalFeeAmount: number;
  nettSales: number;
}

interface SummaryData {
  customers: CustomerSummary[];
  months: string[];
  grandTotals: { grossSales: number; totalMargin: number; totalAdditionalFee: number; nettSales: number };
}

interface LedgerEntry {
  date: string;
  type: string;
  invoiceNo: string;
  kodeGudang: string;
  namaGudang: string;
  kodeItem: string;
  namaItem: string;
  description: string;
  debit: number;
  credit: number;
  saldo: number;
  paymentMethod: string;
}

interface LedgerData {
  customer: string;
  marginPercent: number;
  additionalFeePercent: number;
  entries: LedgerEntry[];
  totals: { totalDebit: number; totalCredit: number; endingBalance: number; marginAmount: number; additionalFeeAmount: number; nettReceivable: number };
  startDate: string | null;
  endDate: string | null;
}

interface CustomerOption {
  name: string;
  marginPercent: number;
}

interface PiutangStatement {
  statement_id: number;
  customer_name: string;
  month: number;
  year: number;
  status: string;
  total_debit: number | string;
  total_credit: number | string;
  balance: number | string;
  margin_percent: number | string;
  additional_fee_percent: number | string;
  nett_receivable: number | string;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(value);
}

function formatShortCurrency(value: number): string {
  if (value === 0) return "-";
  return new Intl.NumberFormat("id-ID").format(value);
}

function getDefaultDateRange(): { start: string; end: string } {
  const now = new Date();
  const end = format(now, "yyyy-MM-dd");
  const start = format(new Date(now.getFullYear(), now.getMonth() - 5, 1), "yyyy-MM-dd");
  return { start, end };
}

function exportSummaryCSV(data: SummaryData) {
  const rows: string[][] = [];
  rows.push(["Monthly Receivable Summary"]);
  rows.push([`Generated: ${format(new Date(), "dd/MM/yyyy HH:mm")}`]);
  rows.push([]);

  const headers = ["Customer", "Store", ...data.months, "Total", "Margin %", "Margin Amt", "Nett"];
  rows.push(headers);

  for (const cust of data.customers) {
    for (const store of cust.stores) {
      const row = [
        cust.customer,
        store.namaGudang,
        ...data.months.map(m => String(store.months[m] || 0)),
        String(store.total),
        String(cust.marginPercent),
        "",
        "",
      ];
      rows.push(row);
    }
    rows.push([
      `${cust.customer} Total`, "",
      ...data.months.map(() => ""),
      String(cust.total),
      `${cust.marginPercent}%`,
      String(cust.marginAmount),
      String(cust.nettSales),
    ]);
    rows.push([]);
  }

  rows.push(["Grand Total", "", ...data.months.map(() => ""), String(data.grandTotals.grossSales), "", String(data.grandTotals.totalMargin), String(data.grandTotals.nettSales)]);

  downloadCSV(rows, `receivable_summary_${format(new Date(), "yyyyMMdd")}.csv`);
}

function exportLedgerCSV(data: LedgerData) {
  const rows: string[][] = [];
  rows.push(["Kartu Piutang - Receivable Ledger"]);
  rows.push([`Customer: ${data.customer}`]);
  rows.push([`Margin: ${data.marginPercent}%`]);
  if (data.additionalFeePercent > 0) rows.push([`Additional Fee: ${data.additionalFeePercent}%`]);
  rows.push([`Period: ${data.startDate || "All"} - ${data.endDate || "All"}`]);
  rows.push([`Generated: ${format(new Date(), "dd/MM/yyyy HH:mm")}`]);
  rows.push([]);
  rows.push(["Tanggal", "Type", "Invoice", "Store", "Item Code", "Item Name", "Keterangan", "Debit", "Kredit", "Saldo"]);

  for (const e of data.entries) {
    rows.push([
      e.date || "",
      e.type,
      e.invoiceNo,
      e.namaGudang,
      e.kodeItem,
      e.namaItem,
      e.description,
      e.debit > 0 ? String(e.debit) : "",
      e.credit > 0 ? String(e.credit) : "",
      String(e.saldo),
    ]);
  }

  rows.push([]);
  rows.push(["", "", "", "", "", "", "Total Debit", String(data.totals.totalDebit), "", ""]);
  rows.push(["", "", "", "", "", "", "Total Kredit", "", String(data.totals.totalCredit), ""]);
  rows.push(["", "", "", "", "", "", `Margin (${data.marginPercent}%)`, String(data.totals.marginAmount), "", ""]);
  if (data.additionalFeePercent > 0) {
    rows.push(["", "", "", "", "", "", `Additional Fee (${data.additionalFeePercent}%)`, String(data.totals.additionalFeeAmount), "", ""]);
  }
  rows.push(["", "", "", "", "", "", "Ending Balance", "", "", String(data.totals.endingBalance)]);
  rows.push(["", "", "", "", "", "", "Nett Receivable", "", "", String(data.totals.nettReceivable)]);

  downloadCSV(rows, `kartu_piutang_${data.customer}_${format(new Date(), "yyyyMMdd")}.csv`);
}

function downloadCSV(rows: string[][], filename: string) {
  const csvContent = rows.map(row =>
    row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(",")
  ).join("\n");

  const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function Receivables() {
  const { isExpanded } = useSidebar();
  const { isLoading: authLoading } = useStoreAuth();
  const [activeTab, setActiveTab] = useState("summary");
  const defaults = getDefaultDateRange();
  const [startDate, setStartDate] = useState(defaults.start);
  const [endDate, setEndDate] = useState(defaults.end);
  const [selectedCustomer, setSelectedCustomer] = useState<string>("");
  const [collapsedCustomers, setCollapsedCustomers] = useState<Record<string, boolean>>({});
  const printRef = useRef<HTMLDivElement>(null);

  const { data: customers } = useQuery<CustomerOption[]>({
    queryKey: ["/api/receivables/customers"],
  });

  const summaryUrl = `/api/receivables/summary?startDate=${startDate}&endDate=${endDate}`;
  const { data: summaryData, isLoading: summaryLoading } = useQuery<SummaryData>({
    queryKey: [summaryUrl],
    enabled: activeTab === "summary",
  });

  const ledgerUrl = selectedCustomer ? `/api/receivables/ledger/${encodeURIComponent(selectedCustomer)}?startDate=${startDate}&endDate=${endDate}` : '';
  const { data: ledgerData, isLoading: ledgerLoading } = useQuery<LedgerData>({
    queryKey: [ledgerUrl],
    enabled: activeTab === "ledger" && !!selectedCustomer,
  });

  const queryClient = useQueryClient();
  const { toast } = useToast();
  const now = new Date();
  const [stmtYear, setStmtYear] = useState(now.getFullYear());
  const [stmtMonth, setStmtMonth] = useState(now.getMonth() + 1);
  const [stmtFilter, setStmtFilter] = useState("all");
  const [viewingStatement, setViewingStatement] = useState<PiutangStatement | null>(null);
  const [downloadingPdfId, setDownloadingPdfId] = useState<number | null>(null);

  const handleDownloadPdf = async (statementId: number, customerName: string) => {
    setDownloadingPdfId(statementId);
    try {
      const token = localStorage.getItem('accessToken');
      const response = await fetch(`/api/generate-pdf/piutang-statement/${statementId}`, {
        method: 'POST',
        credentials: 'include',
        headers: token ? { 'Authorization': `Bearer ${token}` } : {},
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({ message: 'Failed to generate PDF' }));
        throw new Error(err.message);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Statement_${customerName.replace(/[^a-zA-Z0-9]/g, '_')}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast({ title: "PDF Downloaded", description: `Statement for ${customerName} exported successfully.` });
    } catch (error: any) {
      toast({ title: "Export Failed", description: error.message || "Failed to export PDF", variant: "destructive" });
    } finally {
      setDownloadingPdfId(null);
    }
  };

  const stmtUrl = `/api/piutang-statements?year=${stmtYear}&month=${stmtMonth}${stmtFilter !== 'all' ? `&status=${stmtFilter}` : ''}`;
  const { data: statements, isLoading: stmtsLoading } = useQuery<PiutangStatement[]>({
    queryKey: ['/api/piutang-statements', stmtYear, stmtMonth, stmtFilter],
    queryFn: () => fetch(stmtUrl).then(r => r.json()),
    enabled: activeTab === "statements",
  });

  const approveMutation = useMutation({
    mutationFn: (id: number) => apiRequest('PATCH', `/api/piutang-statements/${id}/approve`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/piutang-statements'] });
      toast({ title: "Statement approved" });
      setViewingStatement(null);
    },
  });

  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  const stmtTotals = useMemo(() => {
    if (!statements?.length) return { totalDebit: 0, totalCredit: 0, totalBalance: 0, totalNett: 0 };
    return statements.reduce((acc, s) => ({
      totalDebit: acc.totalDebit + Number(s.total_debit),
      totalCredit: acc.totalCredit + Number(s.total_credit),
      totalBalance: acc.totalBalance + Number(s.balance),
      totalNett: acc.totalNett + Number(s.nett_receivable),
    }), { totalDebit: 0, totalCredit: 0, totalBalance: 0, totalNett: 0 });
  }, [statements]);

  const toggleCustomer = (name: string) => {
    setCollapsedCustomers(prev => ({ ...prev, [name]: !prev[name] }));
  };

  const handlePrint = () => {
    if (!printRef.current) return;
    openPrintWindow({
      sourceEl: printRef.current,
      title: `Kartu Piutang - ${ledgerData?.customer || ''}`,
      styles: RECEIVABLES_PRINT_STYLES,
    });
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
        <Skeleton className="w-32 h-8" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <Sidebar />
      <main className={cn("flex-1 overflow-auto transition-all duration-300", isExpanded ? "ml-64" : "ml-16")}>
        <div className="p-4 sm:p-6 max-w-[100vw] sm:max-w-7xl mx-auto space-y-6 overflow-x-hidden">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h1 className="text-3xl font-bold text-gray-900 dark:text-white flex items-center gap-3">
                <FileText className="w-8 h-8 text-blue-600" />
                Kartu Piutang
              </h1>
              <p className="text-gray-500 dark:text-gray-400 mt-1">
                Receivables &amp; Ledger &middot; {format(new Date(), "EEEE, d MMMM yyyy")}
              </p>
            </div>
          </div>

          {/* Date Range + Customer Selector */}
          <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
            <CardContent className="p-4">
              <div className="flex flex-wrap items-end gap-4">
                <div>
                  <label className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 block">Start Date</label>
                  <Input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="w-40 bg-white dark:bg-gray-700" />
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 block">End Date</label>
                  <Input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className="w-40 bg-white dark:bg-gray-700" />
                </div>
                {activeTab === "ledger" && (
                  <div>
                    <label className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 block">Customer</label>
                    <Select value={selectedCustomer} onValueChange={setSelectedCustomer}>
                      <SelectTrigger className="w-52 bg-white dark:bg-gray-700">
                        <SelectValue placeholder="Select customer..." />
                      </SelectTrigger>
                      <SelectContent>
                        {(customers || []).filter(c => c.name && c.name.trim() !== '').map(c => (
                          <SelectItem key={c.name} value={c.name}>
                            {c.name} {c.marginPercent > 0 ? `(${c.marginPercent}%)` : ''}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <div className="flex gap-2 ml-auto">
                  {activeTab === "summary" && summaryData && (
                    <Button variant="outline" size="sm" className="gap-2" onClick={() => exportSummaryCSV(summaryData)}>
                      <Download className="w-4 h-4" /> Export CSV
                    </Button>
                  )}
                  {activeTab === "ledger" && ledgerData && (
                    <>
                      <Button variant="outline" size="sm" className="gap-2" onClick={() => exportLedgerCSV(ledgerData)}>
                        <Download className="w-4 h-4" /> Export CSV
                      </Button>
                      <Button variant="outline" size="sm" className="gap-2" onClick={handlePrint}>
                        <Printer className="w-4 h-4" /> Print
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
              <TabsTrigger value="summary">Monthly Summary</TabsTrigger>
              <TabsTrigger value="ledger">Kartu Piutang</TabsTrigger>
              <TabsTrigger value="statements">Monthly Statements</TabsTrigger>
            </TabsList>

            {/* ===== MONTHLY SUMMARY TAB ===== */}
            <TabsContent value="summary" className="space-y-4 mt-4">
              {summaryLoading ? (
                <div className="space-y-4">
                  {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-32 w-full" />)}
                </div>
              ) : !summaryData?.customers?.length ? (
                <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                  <CardContent className="p-12 text-center">
                    <CalendarDays className="w-12 h-12 text-gray-300 dark:text-gray-600 mx-auto mb-4" />
                    <p className="text-gray-500 dark:text-gray-400">No sales data found for this date range</p>
                  </CardContent>
                </Card>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                      <CardContent className="p-4">
                        <div className="flex items-center gap-3">
                          <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-900/30">
                            <DollarSign className="w-5 h-5 text-blue-600 dark:text-blue-300" />
                          </div>
                          <div>
                            <p className="text-xs text-gray-500 dark:text-gray-400">Gross Sales</p>
                            <p className="text-lg font-bold text-gray-900 dark:text-white">{formatCurrency(summaryData.grandTotals.grossSales)}</p>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                    <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                      <CardContent className="p-4">
                        <div className="flex items-center gap-3">
                          <div className="p-2 rounded-lg bg-red-50 dark:bg-red-900/30">
                            <TrendingDown className="w-5 h-5 text-red-600 dark:text-red-300" />
                          </div>
                          <div>
                            <p className="text-xs text-gray-500 dark:text-gray-400">Total Margin</p>
                            <p className="text-lg font-bold text-red-600 dark:text-red-300">-{formatCurrency(summaryData.grandTotals.totalMargin)}</p>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                    <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                      <CardContent className="p-4">
                        <div className="flex items-center gap-3">
                          <div className="p-2 rounded-lg bg-green-50 dark:bg-green-900/30">
                            <DollarSign className="w-5 h-5 text-green-600 dark:text-green-300" />
                          </div>
                          <div>
                            <p className="text-xs text-gray-500 dark:text-gray-400">Nett Sales</p>
                            <p className="text-lg font-bold text-green-600 dark:text-green-300">{formatCurrency(summaryData.grandTotals.nettSales)}</p>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </div>

                  {summaryData.customers.map(cust => {
                    const isCollapsed = collapsedCustomers[cust.customer];
                    return (
                      <Card key={cust.customer} className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 overflow-hidden">
                        <CardHeader className="pb-0 bg-gradient-to-r from-slate-50 to-white dark:from-gray-800 dark:to-gray-800 border-b border-gray-200 dark:border-gray-700">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <Building2 className="w-5 h-5 text-blue-600 dark:text-blue-300" />
                              <div>
                                <CardTitle className="text-lg font-bold text-gray-900 dark:text-white">{cust.customer}</CardTitle>
                                <div className="flex items-center gap-3 mt-1">
                                  <Badge variant="outline" className="text-xs text-red-600 border-red-200 dark:text-red-300 dark:border-red-800">
                                    Margin {cust.marginPercent}%
                                  </Badge>
                                  <span className="text-xs text-gray-500 dark:text-gray-400">{cust.stores.length} stores</span>
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-4">
                              <div className="text-right hidden sm:block">
                                <p className="text-xs text-gray-500 dark:text-gray-400">Total</p>
                                <p className="text-sm font-bold text-gray-900 dark:text-white">{formatCurrency(cust.total)}</p>
                              </div>
                              <div className="text-right hidden sm:block">
                                <p className="text-xs text-gray-500 dark:text-gray-400">Nett</p>
                                <p className="text-sm font-bold text-green-600 dark:text-green-300">{formatCurrency(cust.nettSales)}</p>
                              </div>
                              <button onClick={() => toggleCustomer(cust.customer)} className="p-2 hover:bg-gray-200 dark:hover:bg-gray-600 rounded-lg transition-colors">
                                {isCollapsed ? <ChevronDown className="w-5 h-5 text-gray-500" /> : <ChevronUp className="w-5 h-5 text-gray-500" />}
                              </button>
                            </div>
                          </div>
                        </CardHeader>
                        {!isCollapsed && (
                          <CardContent className="p-0">
                            <div className="overflow-x-auto">
                              <table className="w-full text-sm">
                                <thead>
                                  <tr className="bg-gray-50 dark:bg-gray-700/50 border-b border-gray-200 dark:border-gray-600">
                                    <th className="text-left py-2.5 px-4 font-medium text-gray-500 dark:text-gray-400 text-xs uppercase tracking-wider sticky left-0 bg-gray-50 dark:bg-gray-700/50">Store</th>
                                    {summaryData.months.map(m => (
                                      <th key={m} className="text-right py-2.5 px-3 font-medium text-gray-500 dark:text-gray-400 text-xs uppercase tracking-wider whitespace-nowrap">
                                        {format(new Date(m + "-01"), "MMM yyyy")}
                                      </th>
                                    ))}
                                    <th className="text-right py-2.5 px-4 font-medium text-gray-500 dark:text-gray-400 text-xs uppercase tracking-wider">Total</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100 dark:divide-gray-700/50">
                                  {cust.stores.map(store => (
                                    <tr key={store.kodeGudang} className="hover:bg-gray-50 dark:hover:bg-gray-700/30">
                                      <td className="py-2 px-4 text-gray-700 dark:text-gray-300 whitespace-nowrap sticky left-0 bg-white dark:bg-gray-800">
                                        <span className="font-medium">{store.namaGudang}</span>
                                      </td>
                                      {summaryData.months.map(m => (
                                        <td key={m} className="py-2 px-3 text-right text-gray-600 dark:text-gray-300 whitespace-nowrap font-mono text-xs">
                                          {formatShortCurrency(store.months[m] || 0)}
                                        </td>
                                      ))}
                                      <td className="py-2 px-4 text-right font-bold text-gray-900 dark:text-white whitespace-nowrap">
                                        {formatCurrency(store.total)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                                <tfoot>
                                  <tr className="border-t-2 border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-700/30">
                                    <td className="py-2.5 px-4 font-bold text-gray-900 dark:text-white sticky left-0 bg-gray-50 dark:bg-gray-700/30">Customer Total</td>
                                    {summaryData.months.map(m => {
                                      const monthTotal = cust.stores.reduce((s, st) => s + (st.months[m] || 0), 0);
                                      return (
                                        <td key={m} className="py-2.5 px-3 text-right font-bold text-gray-900 dark:text-white whitespace-nowrap font-mono text-xs">
                                          {formatShortCurrency(monthTotal)}
                                        </td>
                                      );
                                    })}
                                    <td className="py-2.5 px-4 text-right font-bold text-gray-900 dark:text-white whitespace-nowrap">{formatCurrency(cust.total)}</td>
                                  </tr>
                                  <tr className="bg-gray-50 dark:bg-gray-700/30">
                                    <td colSpan={summaryData.months.length + 1} className="py-1.5 px-4 text-right text-xs text-red-600 dark:text-red-300 sticky left-0 bg-gray-50 dark:bg-gray-700/30">
                                      Margin ({cust.marginPercent}%): -{formatCurrency(cust.marginAmount)}
                                      {cust.additionalFeePercent > 0 && (
                                        <span className="ml-3 text-orange-600 dark:text-orange-400">
                                          Add. Fee ({cust.additionalFeePercent}%): -{formatCurrency(cust.additionalFeeAmount)}
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-1.5 px-4 text-right font-bold text-green-600 dark:text-green-300 text-sm">
                                      {formatCurrency(cust.nettSales)}
                                    </td>
                                  </tr>
                                </tfoot>
                              </table>
                            </div>
                          </CardContent>
                        )}
                        {isCollapsed && (
                          <CardContent className="py-3 px-4">
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-gray-500 dark:text-gray-400">
                                {cust.stores.length} stores &middot; Gross: {formatCurrency(cust.total)}
                              </span>
                              <span className="font-bold text-green-600 dark:text-green-300">
                                Nett: {formatCurrency(cust.nettSales)}
                              </span>
                            </div>
                          </CardContent>
                        )}
                      </Card>
                    );
                  })}
                </>
              )}
            </TabsContent>

            {/* ===== KARTU PIUTANG (LEDGER) TAB ===== */}
            <TabsContent value="ledger" className="space-y-4 mt-4">
              {!selectedCustomer ? (
                <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                  <CardContent className="p-12 text-center">
                    <Building2 className="w-12 h-12 text-gray-300 dark:text-gray-600 mx-auto mb-4" />
                    <p className="text-gray-500 dark:text-gray-400">Select a customer to view their receivable ledger</p>
                  </CardContent>
                </Card>
              ) : ledgerLoading ? (
                <div className="space-y-4">
                  {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-20 w-full" />)}
                </div>
              ) : !ledgerData?.entries?.length ? (
                <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                  <CardContent className="p-12 text-center">
                    <FileText className="w-12 h-12 text-gray-300 dark:text-gray-600 mx-auto mb-4" />
                    <p className="text-gray-500 dark:text-gray-400">No transactions found for {selectedCustomer} in this period</p>
                  </CardContent>
                </Card>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                      <CardContent className="p-4">
                        <p className="text-xs text-gray-500 dark:text-gray-400">Total Debit (Sales)</p>
                        <p className="text-lg font-bold text-gray-900 dark:text-white">{formatCurrency(ledgerData.totals.totalDebit)}</p>
                      </CardContent>
                    </Card>
                    <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                      <CardContent className="p-4">
                        <p className="text-xs text-gray-500 dark:text-gray-400">Total Kredit (Payments)</p>
                        <p className="text-lg font-bold text-red-600 dark:text-red-300">{formatCurrency(ledgerData.totals.totalCredit)}</p>
                      </CardContent>
                    </Card>
                    <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                      <CardContent className="p-4">
                        <p className="text-xs text-gray-500 dark:text-gray-400">Ending Balance</p>
                        <p className="text-lg font-bold text-blue-600 dark:text-blue-300">{formatCurrency(ledgerData.totals.endingBalance)}</p>
                      </CardContent>
                    </Card>
                  </div>

                  <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm font-semibold text-gray-700 dark:text-gray-300">Receivable Calculation</CardTitle>
                    </CardHeader>
                    <CardContent className="p-4 pt-0">
                      <div className={`grid grid-cols-1 sm:grid-cols-2 ${ledgerData.additionalFeePercent > 0 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-4 items-end`}>
                        <div className="space-y-1">
                          <p className="text-xs text-gray-500 dark:text-gray-400">Gross Sales (Debit)</p>
                          <p className="text-base font-bold text-gray-900 dark:text-white">{formatCurrency(ledgerData.totals.totalDebit)}</p>
                        </div>
                        <div className="space-y-1">
                          <p className="text-xs text-gray-500 dark:text-gray-400">Margin ({ledgerData.marginPercent}%)</p>
                          <p className="text-base font-bold text-amber-600 dark:text-amber-400">-{formatCurrency(ledgerData.totals.marginAmount)}</p>
                        </div>
                        {ledgerData.additionalFeePercent > 0 && (
                          <div className="space-y-1">
                            <p className="text-xs text-gray-500 dark:text-gray-400">Additional Fee ({ledgerData.additionalFeePercent}%)</p>
                            <p className="text-base font-bold text-orange-600 dark:text-orange-400">-{formatCurrency(ledgerData.totals.additionalFeeAmount)}</p>
                          </div>
                        )}
                        <div className="space-y-1">
                          <p className="text-xs text-gray-500 dark:text-gray-400">Nett Receivable</p>
                          <p className="text-xl font-bold text-green-600 dark:text-green-300">{formatCurrency(ledgerData.totals.nettReceivable)}</p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>

                  <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 overflow-hidden">
                    <CardHeader className="pb-2 bg-gradient-to-r from-slate-50 to-white dark:from-gray-800 dark:to-gray-800 border-b border-gray-200 dark:border-gray-700">
                      <div className="flex items-center justify-between">
                        <CardTitle className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                          <Building2 className="w-5 h-5 text-blue-600" />
                          {ledgerData.customer}
                          <Badge variant="outline" className="text-xs text-red-600 border-red-200 dark:text-red-300 dark:border-red-800 ml-2">
                            Margin {ledgerData.marginPercent}%
                          </Badge>
                        </CardTitle>
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                          {ledgerData.entries.length} entries
                        </span>
                      </div>
                    </CardHeader>
                    <CardContent className="p-0">
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="bg-gray-50 dark:bg-gray-700/50 border-b border-gray-200 dark:border-gray-600">
                              <th className="text-left py-2.5 px-3 font-medium text-gray-500 dark:text-gray-400 text-xs uppercase">Tanggal</th>
                              <th className="text-left py-2.5 px-3 font-medium text-gray-500 dark:text-gray-400 text-xs uppercase">Type</th>
                              <th className="text-left py-2.5 px-3 font-medium text-gray-500 dark:text-gray-400 text-xs uppercase">Invoice</th>
                              <th className="text-left py-2.5 px-3 font-medium text-gray-500 dark:text-gray-400 text-xs uppercase">Keterangan</th>
                              <th className="text-right py-2.5 px-3 font-medium text-gray-500 dark:text-gray-400 text-xs uppercase">Debit</th>
                              <th className="text-right py-2.5 px-3 font-medium text-gray-500 dark:text-gray-400 text-xs uppercase">Kredit</th>
                              <th className="text-right py-2.5 px-3 font-medium text-gray-500 dark:text-gray-400 text-xs uppercase">Saldo</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100 dark:divide-gray-700/50">
                            {ledgerData.entries.map((e, i) => (
                              <tr key={`${e.type}-${e.invoiceNo}-${i}`}
                                className={cn(
                                  "hover:bg-gray-50 dark:hover:bg-gray-700/30 transition-colors",
                                  e.type !== 'Sale' && "bg-amber-50/50 dark:bg-amber-900/10"
                                )}
                              >
                                <td className="py-2 px-3 text-gray-600 dark:text-gray-300 whitespace-nowrap">
                                  {e.date ? format(new Date(e.date + "T00:00:00"), "dd/MM/yyyy") : "-"}
                                </td>
                                <td className="py-2 px-3">
                                  <Badge variant={e.type === 'Sale' ? 'default' : 'secondary'} className="text-xs">
                                    {e.type}
                                  </Badge>
                                </td>
                                <td className="py-2 px-3 text-gray-500 dark:text-gray-400 font-mono text-xs">{e.invoiceNo}</td>
                                <td className="py-2 px-3 text-gray-700 dark:text-gray-300 max-w-xs truncate" title={e.description}>
                                  {e.description}
                                </td>
                                <td className="py-2 px-3 text-right font-medium text-gray-900 dark:text-white whitespace-nowrap">
                                  {e.debit > 0 ? formatCurrency(e.debit) : "-"}
                                </td>
                                <td className="py-2 px-3 text-right font-medium text-red-600 dark:text-red-300 whitespace-nowrap">
                                  {e.credit > 0 ? formatCurrency(e.credit) : "-"}
                                </td>
                                <td className="py-2 px-3 text-right font-bold text-blue-700 dark:text-blue-300 whitespace-nowrap">
                                  {formatCurrency(e.saldo)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot>
                            <tr className="border-t-2 border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-700/30">
                              <td colSpan={4} className="py-3 px-3 font-bold text-gray-900 dark:text-white">TOTAL</td>
                              <td className="py-3 px-3 text-right font-bold text-gray-900 dark:text-white">{formatCurrency(ledgerData.totals.totalDebit)}</td>
                              <td className="py-3 px-3 text-right font-bold text-red-600 dark:text-red-300">{formatCurrency(ledgerData.totals.totalCredit)}</td>
                              <td className="py-3 px-3 text-right font-bold text-blue-700 dark:text-blue-300">{formatCurrency(ledgerData.totals.endingBalance)}</td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </CardContent>
                  </Card>
                </>
              )}
            </TabsContent>

            {/* ===== MONTHLY STATEMENTS TAB ===== */}
            <TabsContent value="statements" className="space-y-4 mt-4">
              {viewingStatement ? (
                <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                  <CardHeader className="pb-3">
                    <div className="flex items-center gap-3">
                      <Button variant="ghost" size="sm" onClick={() => setViewingStatement(null)}>
                        <ArrowLeft className="w-4 h-4 mr-1" /> Back
                      </Button>
                      <CardTitle className="text-lg">{viewingStatement.customer_name} - {monthNames[viewingStatement.month - 1]} {viewingStatement.year}</CardTitle>
                      <Badge variant={viewingStatement.status === 'approved' ? 'default' : 'secondary'} className={viewingStatement.status === 'approved' ? 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300' : ''}>
                        {viewingStatement.status}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-6">
                      <div className="p-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg">
                        <p className="text-xs text-gray-500 dark:text-gray-400">Total Debit (Sales)</p>
                        <p className="text-lg font-bold text-gray-900 dark:text-white">{formatCurrency(Number(viewingStatement.total_debit))}</p>
                      </div>
                      <div className="p-3 bg-green-50 dark:bg-green-900/20 rounded-lg">
                        <p className="text-xs text-gray-500 dark:text-gray-400">Total Credit (Payments)</p>
                        <p className="text-lg font-bold text-green-600 dark:text-green-300">{formatCurrency(Number(viewingStatement.total_credit))}</p>
                      </div>
                      <div className="p-3 bg-gray-50 dark:bg-gray-700/30 rounded-lg">
                        <p className="text-xs text-gray-500 dark:text-gray-400">Balance</p>
                        <p className="text-lg font-bold text-gray-900 dark:text-white">{formatCurrency(Number(viewingStatement.balance))}</p>
                      </div>
                      <div className="p-3 bg-amber-50 dark:bg-amber-900/20 rounded-lg">
                        <p className="text-xs text-gray-500 dark:text-gray-400">Margin ({Number(viewingStatement.margin_percent)}%)</p>
                        <p className="text-lg font-bold text-amber-600 dark:text-amber-400">-{formatCurrency(Number(viewingStatement.balance) * Number(viewingStatement.margin_percent) / 100)}</p>
                      </div>
                      {Number(viewingStatement.additional_fee_percent) > 0 && (
                        <div className="p-3 bg-orange-50 dark:bg-orange-900/20 rounded-lg">
                          <p className="text-xs text-gray-500 dark:text-gray-400">Additional Fee ({Number(viewingStatement.additional_fee_percent)}%)</p>
                          <p className="text-lg font-bold text-orange-600 dark:text-orange-400">-{formatCurrency(Number(viewingStatement.balance) * (1 - Number(viewingStatement.margin_percent) / 100) * Number(viewingStatement.additional_fee_percent) / 100)}</p>
                        </div>
                      )}
                      <div className="p-3 bg-emerald-50 dark:bg-emerald-900/20 rounded-lg">
                        <p className="text-xs text-gray-500 dark:text-gray-400">Nett Receivable</p>
                        <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400">{formatCurrency(Number(viewingStatement.nett_receivable))}</p>
                      </div>
                    </div>
                    {viewingStatement.status === 'pending' && (
                      <Button onClick={() => approveMutation.mutate(viewingStatement.statement_id)} disabled={approveMutation.isPending} className="bg-green-600 hover:bg-green-700 text-white">
                        <CheckCircle className="w-4 h-4 mr-2" />
                        {approveMutation.isPending ? 'Approving...' : 'Approve Statement'}
                      </Button>
                    )}
                    {viewingStatement.status === 'approved' && viewingStatement.approved_by && (
                      <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">
                        Approved by {viewingStatement.approved_by} on {viewingStatement.approved_at ? format(new Date(viewingStatement.approved_at), "dd/MM/yyyy HH:mm") : ''}
                      </p>
                    )}
                  </CardContent>
                </Card>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2">
                      <Calendar className="w-4 h-4 text-gray-500" />
                      <Select value={String(stmtMonth)} onValueChange={v => setStmtMonth(Number(v))}>
                        <SelectTrigger className="w-32 bg-white dark:bg-gray-700">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {monthNames.map((m, i) => (
                            <SelectItem key={i} value={String(i + 1)}>{m}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Select value={String(stmtYear)} onValueChange={v => setStmtYear(Number(v))}>
                        <SelectTrigger className="w-24 bg-white dark:bg-gray-700">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map(y => (
                            <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Select value={stmtFilter} onValueChange={setStmtFilter}>
                      <SelectTrigger className="w-32 bg-white dark:bg-gray-700">
                        <SelectValue placeholder="Status" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Status</SelectItem>
                        <SelectItem value="pending">Pending</SelectItem>
                        <SelectItem value="approved">Approved</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {stmtsLoading ? (
                    <div className="space-y-3">
                      {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-16 w-full" />)}
                    </div>
                  ) : !statements?.length ? (
                    <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                      <CardContent className="p-12 text-center">
                        <FileText className="w-12 h-12 text-gray-300 dark:text-gray-600 mx-auto mb-4" />
                        <p className="text-gray-500 dark:text-gray-400">No statements found for {monthNames[stmtMonth - 1]} {stmtYear}</p>
                        <p className="text-sm text-gray-400 dark:text-gray-300 mt-1">Statements are auto-generated when sales data exists</p>
                      </CardContent>
                    </Card>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                          <CardContent className="p-4">
                            <p className="text-xs text-gray-500 dark:text-gray-400">Total Debit</p>
                            <p className="text-lg font-bold text-gray-900 dark:text-white">{formatCurrency(stmtTotals.totalDebit)}</p>
                          </CardContent>
                        </Card>
                        <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                          <CardContent className="p-4">
                            <p className="text-xs text-gray-500 dark:text-gray-400">Total Credit</p>
                            <p className="text-lg font-bold text-green-600 dark:text-green-300">{formatCurrency(stmtTotals.totalCredit)}</p>
                          </CardContent>
                        </Card>
                        <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                          <CardContent className="p-4">
                            <p className="text-xs text-gray-500 dark:text-gray-400">Total Balance</p>
                            <p className="text-lg font-bold text-gray-900 dark:text-white">{formatCurrency(stmtTotals.totalBalance)}</p>
                          </CardContent>
                        </Card>
                        <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                          <CardContent className="p-4">
                            <p className="text-xs text-gray-500 dark:text-gray-400">Nett Receivable</p>
                            <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400">{formatCurrency(stmtTotals.totalNett)}</p>
                          </CardContent>
                        </Card>
                      </div>

                      <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 overflow-hidden">
                        <Table>
                          <TableHeader>
                            <TableRow className="bg-gray-50 dark:bg-gray-700/30">
                              <TableHead>Customer</TableHead>
                              <TableHead className="text-right">Debit</TableHead>
                              <TableHead className="text-right">Credit</TableHead>
                              <TableHead className="text-right">Balance</TableHead>
                              <TableHead className="text-right">Margin</TableHead>
                              <TableHead className="text-right">Nett Receivable</TableHead>
                              <TableHead className="text-center">Status</TableHead>
                              <TableHead className="text-center">Action</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {statements.map(s => (
                              <TableRow key={s.statement_id} className="hover:bg-gray-50 dark:hover:bg-gray-700/20">
                                <TableCell className="font-medium">{s.customer_name}</TableCell>
                                <TableCell className="text-right font-mono text-sm">{formatShortCurrency(Number(s.total_debit))}</TableCell>
                                <TableCell className="text-right font-mono text-sm text-green-600 dark:text-green-300">{formatShortCurrency(Number(s.total_credit))}</TableCell>
                                <TableCell className="text-right font-mono text-sm">{formatShortCurrency(Number(s.balance))}</TableCell>
                                <TableCell className="text-right font-mono text-sm text-amber-600 dark:text-amber-400">{Number(s.margin_percent)}%</TableCell>
                                <TableCell className="text-right font-mono text-sm font-bold text-emerald-600 dark:text-emerald-400">{formatShortCurrency(Number(s.nett_receivable))}</TableCell>
                                <TableCell className="text-center">
                                  <Badge variant={s.status === 'approved' ? 'default' : 'secondary'} className={s.status === 'approved' ? 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300' : ''}>
                                    {s.status}
                                  </Badge>
                                </TableCell>
                                <TableCell className="text-center">
                                  <div className="flex items-center justify-center gap-1">
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="h-8 gap-1.5 text-xs text-purple-700 border-purple-200 hover:bg-purple-50 dark:text-purple-400 dark:border-purple-700 dark:hover:bg-purple-900/30"
                                      onClick={() => handleDownloadPdf(s.statement_id, s.customer_name)}
                                      disabled={downloadingPdfId === s.statement_id}
                                    >
                                      {downloadingPdfId === s.statement_id ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <Download className="w-3.5 h-3.5" />
                                      )}
                                      PDF
                                    </Button>
                                    <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => setViewingStatement(s)}>
                                      <Eye className="w-4 h-4" />
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </Card>
                    </>
                  )}
                </>
              )}
            </TabsContent>
          </Tabs>

          {/* Hidden Print Layout */}
          <div className="hidden">
            <div ref={printRef}>
              {ledgerData && (
                <div>
                  <div className="header">
                    <h1>KARTU PIUTANG</h1>
                    <h2>{ledgerData.customer}</h2>
                    <div className="meta">
                      <span>Margin: {ledgerData.marginPercent}%</span>
                      <span>Periode: {ledgerData.startDate ? format(new Date(ledgerData.startDate + "T00:00:00"), "dd/MM/yyyy") : "All"} s/d {ledgerData.endDate ? format(new Date(ledgerData.endDate + "T00:00:00"), "dd/MM/yyyy") : "All"}</span>
                    </div>
                    <div className="meta">
                      <span>Mata Uang: Rupiah</span>
                      <span>Printed: {format(new Date(), "dd/MM/yyyy HH:mm")}</span>
                    </div>
                  </div>

                  <table>
                    <thead>
                      <tr>
                        <th>Tanggal</th>
                        <th>Type</th>
                        <th>Invoice</th>
                        <th>Keterangan</th>
                        <th className="right">Debit</th>
                        <th className="right">Kredit</th>
                        <th className="right">Saldo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledgerData.entries.map((e, i) => (
                        <tr key={i} className={e.type !== 'Sale' ? 'payment-row' : 'sale-row'}>
                          <td>{e.date ? format(new Date(e.date + "T00:00:00"), "dd/MM/yyyy") : "-"}</td>
                          <td>{e.type}</td>
                          <td>{e.invoiceNo}</td>
                          <td>{e.description}</td>
                          <td className="right debit">{e.debit > 0 ? formatShortCurrency(e.debit) : "-"}</td>
                          <td className="right credit">{e.credit > 0 ? formatShortCurrency(e.credit) : "-"}</td>
                          <td className="right bold">{formatShortCurrency(e.saldo)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="summary-row">
                        <td colSpan={4} className="bold">TOTAL</td>
                        <td className="right bold">{formatShortCurrency(ledgerData.totals.totalDebit)}</td>
                        <td className="right bold credit">{formatShortCurrency(ledgerData.totals.totalCredit)}</td>
                        <td className="right bold">{formatShortCurrency(ledgerData.totals.endingBalance)}</td>
                      </tr>
                      <tr>
                        <td colSpan={4} className="right">Margin ({ledgerData.marginPercent}%)</td>
                        <td colSpan={3} className="right bold">-{formatShortCurrency(ledgerData.totals.marginAmount)}</td>
                      </tr>
                      {ledgerData.additionalFeePercent > 0 && (
                        <tr>
                          <td colSpan={4} className="right">Additional Fee ({ledgerData.additionalFeePercent}%)</td>
                          <td colSpan={3} className="right bold">-{formatShortCurrency(ledgerData.totals.additionalFeeAmount)}</td>
                        </tr>
                      )}
                      <tr className="summary-row">
                        <td colSpan={4} className="right bold">Nett Receivable</td>
                        <td colSpan={3} className="right bold">{formatShortCurrency(ledgerData.totals.nettReceivable)}</td>
                      </tr>
                    </tfoot>
                  </table>

                  <div className="footer">
                    <div className="sig">
                      <p>Prepared by</p>
                      <div className="line">________________</div>
                    </div>
                    <div className="sig">
                      <p>Checked by</p>
                      <div className="line">________________</div>
                    </div>
                    <div className="sig">
                      <p>Approved by</p>
                      <div className="line">________________</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
