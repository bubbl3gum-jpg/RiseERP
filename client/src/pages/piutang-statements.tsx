import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useStoreAuth } from "@/hooks/useStoreAuth";
import { useSidebar } from "@/hooks/useSidebar";
import { cn } from "@/lib/utils";
import { Sidebar } from "@/components/sidebar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Checkbox } from "@/components/ui/checkbox";
import { FileText, Plus, Eye, CheckCircle, Trash2, Printer, ArrowLeft, Calendar, Download, Loader2, RefreshCw } from "lucide-react";
import { format } from "date-fns";

interface PiutangStatement {
  statement_id: number;
  customer_name: string;
  month: number;
  year: number;
  status: string;
  total_debit: string;
  total_credit: string;
  balance: string;
  margin_percent: string;
  additional_fee_percent: string;
  nett_receivable: string;
  entries_snapshot: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

interface EntryRow {
  date: string;
  description: string;
  debit: number;
  credit: number;
  balance: number;
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function formatCurrency(value: number | string): string {
  const num = typeof value === "string" ? parseFloat(value) || 0 : value;
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(num);
}

function formatPercent(value: string | number): string {
  const num = typeof value === "string" ? parseFloat(value) || 0 : value;
  return `${num}%`;
}

export default function PiutangStatements() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { isExpanded } = useSidebar();
  const { isLoading: authLoading } = useStoreAuth();

  const now = new Date();
  const [filterMonth, setFilterMonth] = useState<string>(String(now.getMonth() + 1));
  const [filterYear, setFilterYear] = useState<string>(String(now.getFullYear()));
  const [filterStatus, setFilterStatus] = useState<string>("all");

  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const [genMonth, setGenMonth] = useState<string>(String(now.getMonth() + 1));
  const [genYear, setGenYear] = useState<string>(String(now.getFullYear()));
  const [forceRegenerate, setForceRegenerate] = useState(false);

  const [viewingStatement, setViewingStatement] = useState<PiutangStatement | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const queryParams = new URLSearchParams();
  queryParams.set("year", filterYear);
  queryParams.set("month", filterMonth);
  if (filterStatus !== "all") queryParams.set("status", filterStatus);
  const listUrl = `/api/piutang-statements?${queryParams.toString()}`;

  const { data: statements, isLoading: statementsLoading } = useQuery<PiutangStatement[]>({
    queryKey: ["/api/piutang-statements", filterYear, filterMonth, filterStatus],
    queryFn: async () => {
      const res = await apiRequest("GET", listUrl);
      return res.json();
    },
  });

  const generateMutation = useMutation({
    mutationFn: async (body: { month: number; year: number; forceRegenerate?: boolean }) => {
      const res = await apiRequest("POST", "/api/piutang-statements/generate", body);
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/piutang-statements"] });
      setShowGenerateModal(false);
      setForceRegenerate(false);
      toast({ title: "Statements Generated", description: `Successfully generated ${data.count || 0} statement(s) for ${MONTH_NAMES[parseInt(genMonth) - 1]} ${genYear}.` });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message || "Failed to generate statements", variant: "destructive" });
    },
  });

  const approveMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("PATCH", `/api/piutang-statements/${id}/approve`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/piutang-statements"] });
      if (viewingStatement) {
        setViewingStatement({ ...viewingStatement, status: "approved" });
      }
      toast({ title: "Approved", description: "Statement has been approved." });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message || "Failed to approve statement", variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/piutang-statements/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/piutang-statements"] });
      setDeletingId(null);
      toast({ title: "Deleted", description: "Statement has been deleted." });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message || "Failed to delete statement", variant: "destructive" });
    },
  });

  const [downloadingId, setDownloadingId] = useState<number | null>(null);

  const handleExportPdf = async (statementId: number, customerName: string) => {
    setDownloadingId(statementId);
    try {
      const response = await fetch(`/api/generate-pdf/piutang-statement/${statementId}`, {
        method: 'POST',
        credentials: 'include',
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
      toast({ title: "PDF Downloaded", description: "Statement exported successfully." });
    } catch (error: any) {
      toast({ title: "Export Failed", description: error.message || "Failed to export PDF", variant: "destructive" });
    } finally {
      setDownloadingId(null);
    }
  };

  const parsedEntries = useMemo<EntryRow[]>(() => {
    if (!viewingStatement?.entries_snapshot) return [];
    try {
      return JSON.parse(viewingStatement.entries_snapshot);
    } catch {
      return [];
    }
  }, [viewingStatement]);

  const years = useMemo(() => {
    const current = now.getFullYear();
    return Array.from({ length: 5 }, (_, i) => current - 2 + i);
  }, []);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
        <Skeleton className="w-32 h-8" />
      </div>
    );
  }

  if (viewingStatement) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
        <div className="print-hidden">
          <Sidebar />
        </div>
        <main className={cn("flex-1 overflow-auto transition-all duration-300 print-main", isExpanded ? "ml-64" : "ml-16")}>
          <div className="p-4 sm:p-6 max-w-5xl mx-auto space-y-6">
            <div className="flex items-center justify-between print-hidden">
              <Button variant="ghost" size="sm" className="gap-2" onClick={() => setViewingStatement(null)}>
                <ArrowLeft className="w-4 h-4" /> Back to List
              </Button>
              <div className="flex gap-2">
                {viewingStatement.status === "pending" && (
                  <Button
                    size="sm"
                    className="gap-2 bg-green-600 hover:bg-green-700"
                    onClick={() => approveMutation.mutate(viewingStatement.statement_id)}
                    disabled={approveMutation.isPending}
                  >
                    <CheckCircle className="w-4 h-4" /> Approve
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2"
                  onClick={() => handleExportPdf(viewingStatement.statement_id, viewingStatement.customer_name)}
                  disabled={downloadingId === viewingStatement.statement_id}
                >
                  {downloadingId === viewingStatement.statement_id ? (
                    <><Loader2 className="w-4 h-4 animate-spin" /> Generating...</>
                  ) : (
                    <><Download className="w-4 h-4" /> Export PDF</>
                  )}
                </Button>
                <Button variant="outline" size="sm" className="gap-2" onClick={() => window.print()}>
                  <Printer className="w-4 h-4" /> Print
                </Button>
              </div>
            </div>

            <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 print-card">
              <CardContent className="p-8">
                <div className="text-center mb-8 border-b-2 border-gray-300 dark:border-gray-600 pb-6">
                  <div className="w-16 h-16 bg-blue-100 dark:bg-blue-900/40 rounded-full flex items-center justify-center mx-auto mb-3">
                    <FileText className="w-8 h-8 text-blue-600 dark:text-blue-400" />
                  </div>
                  <h1 className="text-2xl font-bold text-gray-900 dark:text-white">STATEMENT OF ACCOUNT</h1>
                  <h2 className="text-lg text-gray-600 dark:text-gray-300 mt-1">Piutang / Receivable Statement</h2>
                  <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">
                    Period: {MONTH_NAMES[viewingStatement.month - 1]} {viewingStatement.year}
                  </p>
                </div>

                <div className="mb-6 flex justify-between items-start">
                  <div>
                    <p className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider">Customer / Department Store</p>
                    <p className="text-xl font-bold text-gray-900 dark:text-white">{viewingStatement.customer_name}</p>
                  </div>
                  <div className="text-right">
                    <Badge className={cn(
                      "text-sm px-3 py-1",
                      viewingStatement.status === "approved"
                        ? "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-400"
                        : "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-400"
                    )}>
                      {viewingStatement.status === "approved" ? "✓ Approved" : "⏳ Pending"}
                    </Badge>
                    {viewingStatement.approved_by && (
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                        By: {viewingStatement.approved_by}
                        {viewingStatement.approved_at && ` on ${format(new Date(viewingStatement.approved_at), "dd MMM yyyy HH:mm")}`}
                      </p>
                    )}
                  </div>
                </div>

                {parsedEntries.length > 0 && (
                  <div className="mb-6">
                    <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-3">Transaction Details</h3>
                    <div className="overflow-x-auto border border-gray-200 dark:border-gray-700 rounded-lg">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="bg-gray-50 dark:bg-gray-700/50 border-b border-gray-200 dark:border-gray-600">
                            <th className="text-left py-2.5 px-3 font-medium text-gray-500 dark:text-gray-400 text-xs uppercase">Date</th>
                            <th className="text-left py-2.5 px-3 font-medium text-gray-500 dark:text-gray-400 text-xs uppercase">Description</th>
                            <th className="text-right py-2.5 px-3 font-medium text-gray-500 dark:text-gray-400 text-xs uppercase">Debit</th>
                            <th className="text-right py-2.5 px-3 font-medium text-gray-500 dark:text-gray-400 text-xs uppercase">Credit</th>
                            <th className="text-right py-2.5 px-3 font-medium text-gray-500 dark:text-gray-400 text-xs uppercase">Balance</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 dark:divide-gray-700/50">
                          {parsedEntries.map((entry, idx) => (
                            <tr key={idx} className="hover:bg-gray-50 dark:hover:bg-gray-700/30">
                              <td className="py-2 px-3 text-gray-700 dark:text-gray-300 whitespace-nowrap">{entry.date}</td>
                              <td className="py-2 px-3 text-gray-700 dark:text-gray-300">{entry.description}</td>
                              <td className="py-2 px-3 text-right text-gray-700 dark:text-gray-300 font-mono whitespace-nowrap">
                                {entry.debit > 0 ? formatCurrency(entry.debit) : "-"}
                              </td>
                              <td className="py-2 px-3 text-right text-red-600 dark:text-red-400 font-mono whitespace-nowrap">
                                {entry.credit > 0 ? formatCurrency(entry.credit) : "-"}
                              </td>
                              <td className="py-2 px-3 text-right font-bold text-gray-900 dark:text-white font-mono whitespace-nowrap">
                                {formatCurrency(entry.balance)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <div className="border-t-2 border-gray-300 dark:border-gray-600 pt-6">
                  <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-4">Summary</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3">
                    <div className="flex justify-between py-2 border-b border-gray-100 dark:border-gray-700">
                      <span className="text-gray-600 dark:text-gray-400">Total Debit (Sales)</span>
                      <span className="font-bold text-gray-900 dark:text-white">{formatCurrency(viewingStatement.total_debit)}</span>
                    </div>
                    <div className="flex justify-between py-2 border-b border-gray-100 dark:border-gray-700">
                      <span className="text-gray-600 dark:text-gray-400">Total Credit (Settlements)</span>
                      <span className="font-bold text-red-600 dark:text-red-400">-{formatCurrency(viewingStatement.total_credit)}</span>
                    </div>
                    <div className="flex justify-between py-2 border-b border-gray-100 dark:border-gray-700">
                      <span className="text-gray-600 dark:text-gray-400">Balance</span>
                      <span className="font-bold text-gray-900 dark:text-white">{formatCurrency(viewingStatement.balance)}</span>
                    </div>
                    <div className="flex justify-between py-2 border-b border-gray-100 dark:border-gray-700">
                      <span className="text-gray-600 dark:text-gray-400">Margin</span>
                      <span className="font-bold text-orange-600 dark:text-orange-400">-{formatPercent(viewingStatement.margin_percent)}</span>
                    </div>
                    <div className="flex justify-between py-2 border-b border-gray-100 dark:border-gray-700">
                      <span className="text-gray-600 dark:text-gray-400">Additional Fee</span>
                      <span className="font-bold text-orange-600 dark:text-orange-400">-{formatPercent(viewingStatement.additional_fee_percent)}</span>
                    </div>
                    <div className="flex justify-between py-3 border-t-2 border-gray-300 dark:border-gray-600 mt-2">
                      <span className="text-lg font-bold text-gray-900 dark:text-white">Nett Receivable</span>
                      <span className="text-lg font-bold text-green-600 dark:text-green-400">{formatCurrency(viewingStatement.nett_receivable)}</span>
                    </div>
                  </div>
                </div>

                <div className="mt-8 pt-6 border-t border-gray-200 dark:border-gray-700 text-xs text-gray-400 dark:text-gray-500 text-center">
                  <p>Statement generated on {format(new Date(viewingStatement.created_at), "dd MMMM yyyy, HH:mm")}</p>
                  {viewingStatement.updated_at && (
                    <p>Last updated: {format(new Date(viewingStatement.updated_at), "dd MMMM yyyy, HH:mm")}</p>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </main>

        <style>{`
          @media print {
            .print-hidden { display: none !important; }
            .print-main { margin-left: 0 !important; }
            .print-card { border: none !important; box-shadow: none !important; }
            body { background: white !important; }
          }
        `}</style>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <Sidebar />
      <main className={cn("flex-1 overflow-auto transition-all duration-300", isExpanded ? "ml-64" : "ml-16")}>
        <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h1 className="text-3xl font-bold text-gray-900 dark:text-white flex items-center gap-3">
                <FileText className="w-8 h-8 text-blue-600" />
                Monthly Statements (Piutang)
              </h1>
              <p className="text-gray-500 dark:text-gray-400 mt-1">
                Generate and manage monthly receivable statements
              </p>
            </div>
            <Button className="gap-2 bg-blue-600 hover:bg-blue-700" onClick={() => setShowGenerateModal(true)}>
              <Plus className="w-4 h-4" /> Generate Statements
            </Button>
          </div>

          <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
            <CardContent className="p-4">
              <div className="flex flex-wrap items-end gap-4">
                <div>
                  <label className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 block">Month</label>
                  <Select value={filterMonth} onValueChange={setFilterMonth}>
                    <SelectTrigger className="w-36 bg-white dark:bg-gray-700">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {MONTH_NAMES.map((name, idx) => (
                        <SelectItem key={idx + 1} value={String(idx + 1)}>{name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 block">Year</label>
                  <Select value={filterYear} onValueChange={setFilterYear}>
                    <SelectTrigger className="w-28 bg-white dark:bg-gray-700">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {years.map(y => (
                        <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 block">Status</label>
                  <Select value={filterStatus} onValueChange={setFilterStatus}>
                    <SelectTrigger className="w-32 bg-white dark:bg-gray-700">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All</SelectItem>
                      <SelectItem value="pending">Pending</SelectItem>
                      <SelectItem value="approved">Approved</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
            <CardHeader className="pb-3">
              <CardTitle className="text-lg flex items-center gap-2">
                <Calendar className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                Statements for {MONTH_NAMES[parseInt(filterMonth) - 1]} {filterYear}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {statementsLoading ? (
                <div className="p-6 space-y-3">
                  {[1, 2, 3].map(i => <Skeleton key={i} className="h-16 w-full" />)}
                </div>
              ) : !statements || statements.length === 0 ? (
                <div className="p-12 text-center">
                  <FileText className="w-12 h-12 text-gray-300 dark:text-gray-600 mx-auto mb-4" />
                  <p className="text-gray-500 dark:text-gray-400">No statements found for this period</p>
                  <p className="text-sm text-gray-400 dark:text-gray-500 mt-1">Click "Generate Statements" to create new ones</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-gray-50 dark:bg-gray-700/50">
                        <TableHead className="font-medium text-xs uppercase">Customer</TableHead>
                        <TableHead className="font-medium text-xs uppercase">Period</TableHead>
                        <TableHead className="font-medium text-xs uppercase text-right">Total Debit</TableHead>
                        <TableHead className="font-medium text-xs uppercase text-right">Total Credit</TableHead>
                        <TableHead className="font-medium text-xs uppercase text-right">Balance</TableHead>
                        <TableHead className="font-medium text-xs uppercase text-right">Margin %</TableHead>
                        <TableHead className="font-medium text-xs uppercase text-right">Add. Fee %</TableHead>
                        <TableHead className="font-medium text-xs uppercase text-right">Nett Receivable</TableHead>
                        <TableHead className="font-medium text-xs uppercase text-center">Status</TableHead>
                        <TableHead className="font-medium text-xs uppercase text-center">PDF</TableHead>
                        <TableHead className="font-medium text-xs uppercase text-center">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {statements.map((stmt) => (
                        <TableRow key={stmt.statement_id} className="hover:bg-gray-50 dark:hover:bg-gray-700/30">
                          <TableCell className="font-medium text-gray-900 dark:text-white">{stmt.customer_name}</TableCell>
                          <TableCell className="text-gray-600 dark:text-gray-300 whitespace-nowrap">
                            {MONTH_NAMES[stmt.month - 1]} {stmt.year}
                          </TableCell>
                          <TableCell className="text-right font-mono text-gray-700 dark:text-gray-300">{formatCurrency(stmt.total_debit)}</TableCell>
                          <TableCell className="text-right font-mono text-red-600 dark:text-red-400">{formatCurrency(stmt.total_credit)}</TableCell>
                          <TableCell className="text-right font-mono font-bold text-gray-900 dark:text-white">{formatCurrency(stmt.balance)}</TableCell>
                          <TableCell className="text-right text-gray-600 dark:text-gray-300">{formatPercent(stmt.margin_percent)}</TableCell>
                          <TableCell className="text-right text-gray-600 dark:text-gray-300">{formatPercent(stmt.additional_fee_percent)}</TableCell>
                          <TableCell className="text-right font-mono font-bold text-green-600 dark:text-green-400">{formatCurrency(stmt.nett_receivable)}</TableCell>
                          <TableCell className="text-center">
                            <Badge className={cn(
                              "text-xs",
                              stmt.status === "approved"
                                ? "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-400"
                                : "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-400"
                            )}>
                              {stmt.status === "approved" ? "Approved" : "Pending"}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-center">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 gap-1.5 text-xs text-purple-700 border-purple-200 hover:bg-purple-50 dark:text-purple-400 dark:border-purple-700 dark:hover:bg-purple-900/30"
                              onClick={() => handleExportPdf(stmt.statement_id, stmt.customer_name)}
                              disabled={downloadingId === stmt.statement_id}
                            >
                              {downloadingId === stmt.statement_id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              {downloadingId === stmt.statement_id ? "..." : "PDF"}
                            </Button>
                          </TableCell>
                          <TableCell className="text-center">
                            <div className="flex items-center justify-center gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-8 w-8 p-0 text-blue-600 hover:text-blue-700 hover:bg-blue-50 dark:hover:bg-blue-900/30"
                                onClick={() => setViewingStatement(stmt)}
                                title="View"
                              >
                                <Eye className="w-4 h-4" />
                              </Button>
                              {stmt.status === "pending" && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-8 w-8 p-0 text-green-600 hover:text-green-700 hover:bg-green-50 dark:hover:bg-green-900/30"
                                  onClick={() => approveMutation.mutate(stmt.statement_id)}
                                  disabled={approveMutation.isPending}
                                  title="Approve"
                                >
                                  <CheckCircle className="w-4 h-4" />
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-8 w-8 p-0 text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/30"
                                onClick={() => setDeletingId(stmt.statement_id)}
                                title="Delete"
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                      {statements && statements.length > 1 && (
                        <TableRow className="bg-gray-100 dark:bg-gray-700 font-bold border-t-2 border-gray-300 dark:border-gray-500">
                          <TableCell colSpan={2} className="text-gray-900 dark:text-white">Total ({statements.length} customers)</TableCell>
                          <TableCell className="text-right font-mono text-gray-900 dark:text-white">
                            {formatCurrency(statements.reduce((sum, s) => sum + (parseFloat(s.total_debit) || 0), 0))}
                          </TableCell>
                          <TableCell className="text-right font-mono text-red-600 dark:text-red-400">
                            {formatCurrency(statements.reduce((sum, s) => sum + (parseFloat(s.total_credit) || 0), 0))}
                          </TableCell>
                          <TableCell className="text-right font-mono text-gray-900 dark:text-white">
                            {formatCurrency(statements.reduce((sum, s) => sum + (parseFloat(s.balance) || 0), 0))}
                          </TableCell>
                          <TableCell colSpan={2}></TableCell>
                          <TableCell className="text-right font-mono text-green-600 dark:text-green-400">
                            {formatCurrency(statements.reduce((sum, s) => sum + (parseFloat(s.nett_receivable) || 0), 0))}
                          </TableCell>
                          <TableCell colSpan={3}></TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </main>

      <Dialog open={showGenerateModal} onOpenChange={setShowGenerateModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Calendar className="w-5 h-5 text-blue-600" />
              Generate Monthly Statements
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Select the month and year to generate receivable statements for all customers with transactions.
            </p>
            <div className="flex gap-4">
              <div className="flex-1">
                <label className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 block">Month</label>
                <Select value={genMonth} onValueChange={setGenMonth}>
                  <SelectTrigger className="bg-white dark:bg-gray-700">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MONTH_NAMES.map((name, idx) => (
                      <SelectItem key={idx + 1} value={String(idx + 1)}>{name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex-1">
                <label className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 block">Year</label>
                <Select value={genYear} onValueChange={setGenYear}>
                  <SelectTrigger className="bg-white dark:bg-gray-700">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {years.map(y => (
                      <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox 
                id="forceRegenerate" 
                checked={forceRegenerate} 
                onCheckedChange={(checked) => setForceRegenerate(checked === true)} 
              />
              <label htmlFor="forceRegenerate" className="text-sm text-gray-600 dark:text-gray-300 cursor-pointer">
                Regenerate all (replace existing statements for this period)
              </label>
            </div>
            {forceRegenerate && (
              <div className="bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-700 rounded-lg p-3">
                <p className="text-xs text-yellow-700 dark:text-yellow-300">
                  This will delete all existing statements for {MONTH_NAMES[parseInt(genMonth) - 1]} {genYear} and recreate them with the latest transaction data.
                </p>
              </div>
            )}
            <Button
              className="w-full bg-blue-600 hover:bg-blue-700 gap-2"
              onClick={() => generateMutation.mutate({ month: parseInt(genMonth), year: parseInt(genYear), forceRegenerate })}
              disabled={generateMutation.isPending}
            >
              {generateMutation.isPending ? (
                <><Loader2 className="w-4 h-4 animate-spin" /> Generating...</>
              ) : forceRegenerate ? (
                <><RefreshCw className="w-4 h-4" /> Regenerate Statements</>
              ) : (
                "Generate Statements"
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deletingId !== null} onOpenChange={(open) => { if (!open) setDeletingId(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Statement</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete this statement? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => { if (deletingId !== null) deleteMutation.mutate(deletingId); }}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
