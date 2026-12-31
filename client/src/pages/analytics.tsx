import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useStoreAuth } from "@/hooks/useStoreAuth";
import { useGlobalStore } from "@/hooks/useGlobalStore";
import { useSidebar } from "@/hooks/useSidebar";
import { Sidebar } from "@/components/sidebar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { DollarSign, ShoppingCart, TrendingUp, TrendingDown, Package, BarChart3, AlertTriangle, Archive, Repeat, Calendar, CreditCard, ArrowUpRight, ArrowDownRight } from "lucide-react";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar, Cell, LabelList, ReferenceLine, PieChart, Pie } from "recharts";

interface AnalyticsSummary {
  revenue: { today: number; thisWeek: number; thisMonth: number; lastMonth: number };
  netRevenue: { today: number; thisWeek: number; thisMonth: number; lastMonth: number };
  salesCount: { today: number; thisWeek: number; thisMonth: number; lastMonth: number };
  topProducts: Array<{ kodeItem: string; namaItem: string | null; totalRevenue: number; salesCount: number }>;
  salesByStore: Array<{ kodeGudang: string; namaGudang: string | null; totalRevenue: number; salesCount: number }>;
  recentSales: Array<{ penjualanId: number; kodeGudang: string; kodeItem: string; tanggal: string; discByAmount: number; namaGudang: string | null; namaItem: string | null }>;
}

interface SalesTrend {
  trends: Array<{ date: string; revenue: number; salesCount: number }>;
}

interface InventoryAnalytics {
  totalItems: number;
  totalUnits: number;
  lowStockItems: Array<{ kodeItem: string; namaBarang: string; totalQty: number; stores: Array<{ kodeGudang: string; qty: number }> }>;
  deadStock: Array<{ kodeItem: string; namaBarang: string; totalQty: number; daysSinceLastSale: number }>;
  inventoryByStore: Array<{ kodeGudang: string; namaGudang: string | null; totalItems: number; totalUnits: number }>;
  stockAging: Array<{ ageGroup: string; count: number; totalQty: number }>;
}

interface ProductPerformance {
  bestProducts: Array<{ kodeItem: string; namaItem: string; totalRevenue: number; salesCount: number; avgPrice: number; revenueShare: number }>;
  worstProducts: Array<{ kodeItem: string; namaItem: string; totalRevenue: number; salesCount: number; avgPrice: number; revenueShare: number }>;
  productDetails: Array<{ kodeItem: string; namaItem: string; totalRevenue: number; salesCount: number; avgPrice: number; revenueShare: number }>;
}

interface InventoryTurnover {
  overallTurnover: number;
  byProduct: Array<{ kodeItem: string; namaItem: string; soldQty: number; currentStock: number; turnoverRatio: number; daysOfInventory: number }>;
  byStore: Array<{ kodeGudang: string; namaGudang: string; totalSold: number; totalStock: number; turnoverRatio: number }>;
}

interface SalesGrowth {
  monthlyGrowth: Array<{ month: string; revenue: number; salesCount: number; prevRevenue: number; prevSalesCount: number; revenueGrowth: number; salesGrowth: number }>;
  paymentMethodBreakdown: Array<{ paymentMethod: string; totalRevenue: number; salesCount: number; percentage: number }>;
  hourlyPattern: Array<{ dayOfWeek: number; salesCount: number }>;
}

interface ForecastData {
  dailySales: Array<{ date: string; unitsSold: number; revenue: number }>;
  movingAverages: { avg7DayRevenue: number; avg30DayRevenue: number; avg7DayUnits: number; avg30DayUnits: number };
  forecast: Array<{ date: string; projectedRevenue: number; projectedUnits: number }>;
  trend: { percentage: number; direction: string };
  projections: { monthlyRevenue: number; monthlyUnits: number };
}

interface RestockData {
  suggestions: Array<{ kodeItem: string; namaItem: string; kelompok: string | null; totalSold30d: number; dailyVelocity: number; currentStock: number; daysOfStock: number; restockQty: number; urgency: 'critical' | 'warning' | 'normal' | 'overstocked' }>;
  summary: { critical: number; warning: number; normal: number; overstocked: number; totalItems: number };
  leadTimeDays: number;
}

interface ABCData {
  items: Array<{ kodeItem: string; namaItem: string; kelompok: string | null; totalRevenue: number; unitsSold: number; revenueShare: number; cumulativePercentage: number; classification: 'A' | 'B' | 'C' }>;
  distribution: { A: { count: number; revenue: number; percentage: number }; B: { count: number; revenue: number; percentage: number }; C: { count: number; revenue: number; percentage: number } };
  totalRevenue: number;
  totalItems: number;
  period: string;
}

interface FinancialData {
  period: string;
  grossSales: number;
  totalMargin: number;
  totalAdditionalFee: number;
  totalNettReceivable: number;
  totalPayments: number;
  outstandingBalance: number;
  storeCount: number;
  transactionCount: number;
  customers: Array<{
    customerName: string;
    grossSales: number;
    marginPercent: number;
    marginAmount: number;
    additionalFeePercent: number;
    additionalFeeAmount: number;
    nettReceivable: number;
    transactions: number;
  }>;
}

function formatCurrency(value: number | string): string {
  const num = typeof value === "string" ? parseFloat(value) : value;
  if (isNaN(num)) return "Rp 0";
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(num);
}

function formatCompact(value: number): string {
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toString();
}

type Period = "today" | "thisWeek" | "thisMonth" | "lastMonth";

const PERIOD_LABELS: Record<Period, string> = {
  today: "Today",
  thisWeek: "This Week",
  thisMonth: "This Month",
  lastMonth: "Last Month",
};

export default function Analytics() {
  const { isExpanded } = useSidebar();
  const { user, isLoading: authLoading } = useStoreAuth();
  const { effectiveStoreId, scopeType, isStoreLocked } = useGlobalStore();
  const [period, setPeriod] = useState<Period>("thisMonth");
  const [trendPeriod, setTrendPeriod] = useState<"daily" | "monthly">("daily");

  const scopeLabel = scopeType === 'own' ? (effectiveStoreId || 'Your Store') : scopeType === 'assigned' ? 'Assigned Stores' : 'All Stores';

  const { data: summary, isLoading: summaryLoading } = useQuery<AnalyticsSummary>({
    queryKey: ["/api/analytics/summary", period, scopeType, effectiveStoreId],
    queryFn: async () => {
      const token = localStorage.getItem('accessToken');
      const headers: HeadersInit = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`/api/analytics/summary?period=${period}`, { credentials: 'include', headers });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    retry: false,
  });

  const { data: salesTrends, isLoading: trendsLoading } = useQuery<SalesTrend>({
    queryKey: ["/api/analytics/sales-trends", trendPeriod, scopeType, effectiveStoreId],
    queryFn: async () => {
      const token = localStorage.getItem('accessToken');
      const headers: HeadersInit = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`/api/analytics/sales-trends?period=${trendPeriod}&months=6`, { credentials: 'include', headers });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    retry: false,
  });

  const { data: inventory, isLoading: inventoryLoading } = useQuery<InventoryAnalytics>({
    queryKey: ["/api/analytics/inventory", scopeType, effectiveStoreId],
    queryFn: async () => {
      const token = localStorage.getItem('accessToken');
      const headers: HeadersInit = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`/api/analytics/inventory`, { credentials: 'include', headers });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    retry: false,
  });

  const [perfPeriod, setPerfPeriod] = useState<string>("thisMonth");

  const { data: productPerf, isLoading: perfLoading } = useQuery<ProductPerformance>({
    queryKey: ["/api/analytics/product-performance", perfPeriod, scopeType, effectiveStoreId],
    queryFn: async () => {
      const token = localStorage.getItem('accessToken');
      const headers: HeadersInit = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`/api/analytics/product-performance?period=${perfPeriod}`, { credentials: 'include', headers });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    retry: false,
  });

  const { data: turnover, isLoading: turnoverLoading } = useQuery<InventoryTurnover>({
    queryKey: ["/api/analytics/inventory-turnover", scopeType, effectiveStoreId],
    queryFn: async () => {
      const token = localStorage.getItem('accessToken');
      const headers: HeadersInit = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`/api/analytics/inventory-turnover`, { credentials: 'include', headers });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    retry: false,
  });

  const { data: salesGrowth, isLoading: growthLoading } = useQuery<SalesGrowth>({
    queryKey: ["/api/analytics/sales-growth", scopeType, effectiveStoreId],
    queryFn: async () => {
      const token = localStorage.getItem('accessToken');
      const headers: HeadersInit = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`/api/analytics/sales-growth`, { credentials: 'include', headers });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    retry: false,
  });

  const [abcPeriod, setAbcPeriod] = useState<string>("90d");
  const [financialPeriod, setFinancialPeriod] = useState<string>("30d");

  const { data: forecastData, isLoading: forecastLoading } = useQuery<ForecastData>({
    queryKey: ["/api/analytics/forecast", scopeType, effectiveStoreId],
    queryFn: async () => {
      const token = localStorage.getItem('accessToken');
      const headers: HeadersInit = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`/api/analytics/forecast`, { credentials: 'include', headers });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    retry: false,
  });

  const { data: restockData, isLoading: restockLoading } = useQuery<RestockData>({
    queryKey: ["/api/analytics/restock", scopeType, effectiveStoreId],
    queryFn: async () => {
      const token = localStorage.getItem('accessToken');
      const headers: HeadersInit = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`/api/analytics/restock`, { credentials: 'include', headers });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    retry: false,
  });

  const { data: abcData, isLoading: abcLoading } = useQuery<ABCData>({
    queryKey: ["/api/analytics/abc", abcPeriod, scopeType, effectiveStoreId],
    queryFn: async () => {
      const token = localStorage.getItem('accessToken');
      const headers: HeadersInit = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`/api/analytics/abc?period=${abcPeriod}`, { credentials: 'include', headers });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    retry: false,
  });

  const { data: financialData, isLoading: financialLoading } = useQuery<FinancialData>({
    queryKey: ["/api/analytics/financial", financialPeriod, scopeType, effectiveStoreId],
    queryFn: async () => {
      const token = localStorage.getItem('accessToken');
      const headers: HeadersInit = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`/api/analytics/financial?period=${financialPeriod}`, { credentials: 'include', headers });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    retry: false,
  });

  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const currentRevenue = summary ? Number(summary.revenue[period]) || 0 : 0;
  const lastMonthRevenue = summary ? Number(summary.revenue.lastMonth) || 0 : 0;
  const revenueChange = lastMonthRevenue > 0 ? ((currentRevenue - lastMonthRevenue) / lastMonthRevenue) * 100 : 0;

  const currentNetRevenue = summary?.netRevenue ? Number(summary.netRevenue[period]) || 0 : 0;
  const marginDeduction = currentRevenue - currentNetRevenue;

  const currentSalesCount = summary
    ? Number((summary.salesCount as any)[period]) || 0
    : 0;

  const avgOrderValue = currentSalesCount > 0 ? currentRevenue / currentSalesCount : 0;

  const trendData = (salesTrends?.trends || []).map((t) => ({
    date: t.date,
    revenue: Number(t.revenue) || 0,
    salesCount: Number(t.salesCount) || 0,
  }));

  const topProducts = (summary?.topProducts || []).slice(0, 10).map((p) => ({
    name: p.namaItem || p.kodeItem,
    revenue: Number(p.totalRevenue) || 0,
    sales: Number(p.salesCount) || 0,
  }));

  const salesByStore = [...(summary?.salesByStore || [])]
    .sort((a, b) => Number(b.totalRevenue) - Number(a.totalRevenue));
  const totalStoreRevenue = salesByStore.reduce((s, r) => s + (Number(r.totalRevenue) || 0), 0);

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
        <div className="p-6 max-w-7xl mx-auto space-y-6">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Analytics</h1>
              <p className="text-gray-500 dark:text-gray-400 mt-1 flex items-center gap-2">
                Business performance overview &middot; {format(new Date(), "EEEE, d MMMM yyyy")}
                {scopeType !== 'all' && (
                  <Badge variant="outline" className="text-xs">
                    {scopeLabel}
                  </Badge>
                )}
              </p>
            </div>
            <Select value={period} onValueChange={(v) => setPeriod(v as Period)}>
              <SelectTrigger className="w-44 bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="today">Today</SelectItem>
                <SelectItem value="thisWeek">This Week</SelectItem>
                <SelectItem value="thisMonth">This Month</SelectItem>
                <SelectItem value="lastMonth">Last Month</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-gray-500 dark:text-gray-400">Gross Revenue</p>
                    {summaryLoading ? (
                      <Skeleton className="h-8 w-32" />
                    ) : (
                      <p className="text-2xl font-bold text-gray-900 dark:text-white">{formatCurrency(currentRevenue)}</p>
                    )}
                    {!summaryLoading && period === "thisMonth" && (
                      <Badge variant="outline" className={cn("text-xs font-medium", revenueChange >= 0 ? "text-green-600 border-green-200 bg-green-50 dark:text-green-300 dark:border-green-800 dark:bg-green-900/30" : "text-red-600 border-red-200 bg-red-50 dark:text-red-300 dark:border-red-800 dark:bg-red-900/30")}>
                        {revenueChange >= 0 ? <TrendingUp className="w-3 h-3 mr-1" /> : <TrendingDown className="w-3 h-3 mr-1" />}
                        {revenueChange >= 0 ? "+" : ""}{revenueChange.toFixed(1)}% vs last month
                      </Badge>
                    )}
                  </div>
                  <div className="p-3 rounded-xl bg-green-50 dark:bg-green-900/30">
                    <DollarSign className="w-6 h-6 text-green-600 dark:text-green-300" />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-gray-500 dark:text-gray-400">Net Revenue</p>
                    {summaryLoading ? (
                      <Skeleton className="h-8 w-32" />
                    ) : (
                      <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-400">{formatCurrency(currentNetRevenue)}</p>
                    )}
                    {!summaryLoading && marginDeduction > 0 && (
                      <Badge variant="outline" className="text-xs font-medium text-red-600 border-red-200 bg-red-50 dark:text-red-300 dark:border-red-800 dark:bg-red-900/30">
                        <TrendingDown className="w-3 h-3 mr-1" />
                        -{formatCurrency(marginDeduction)} margin
                      </Badge>
                    )}
                  </div>
                  <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-900/30">
                    <DollarSign className="w-6 h-6 text-emerald-700 dark:text-emerald-400" />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-gray-500 dark:text-gray-400">Sales Count</p>
                    {summaryLoading ? (
                      <Skeleton className="h-8 w-20" />
                    ) : (
                      <p className="text-2xl font-bold text-gray-900 dark:text-white">{currentSalesCount.toLocaleString("id-ID")}</p>
                    )}
                    <p className="text-xs text-gray-400 dark:text-gray-300">{PERIOD_LABELS[period]}</p>
                  </div>
                  <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-900/30">
                    <ShoppingCart className="w-6 h-6 text-blue-600 dark:text-blue-300" />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-gray-500 dark:text-gray-400">Avg Order Value</p>
                    {summaryLoading ? (
                      <Skeleton className="h-8 w-28" />
                    ) : (
                      <p className="text-2xl font-bold text-gray-900 dark:text-white">{formatCurrency(avgOrderValue)}</p>
                    )}
                    <p className="text-xs text-gray-400 dark:text-gray-300">{PERIOD_LABELS[period]}</p>
                  </div>
                  <div className="p-3 rounded-xl bg-purple-50 dark:bg-purple-900/30">
                    <BarChart3 className="w-6 h-6 text-purple-600 dark:text-purple-400" />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-gray-500 dark:text-gray-400">Inventory Units</p>
                    {inventoryLoading ? (
                      <Skeleton className="h-8 w-20" />
                    ) : (
                      <p className="text-2xl font-bold text-gray-900 dark:text-white">{(inventory?.totalUnits || 0).toLocaleString("id-ID")}</p>
                    )}
                    <p className="text-xs text-gray-400 dark:text-gray-300">{(inventory?.totalItems || 0).toLocaleString("id-ID")} items</p>
                  </div>
                  <div className="p-3 rounded-xl bg-orange-50 dark:bg-orange-900/30">
                    <Package className="w-6 h-6 text-orange-600 dark:text-orange-400" />
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Charts Section */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Sales Trend */}
            <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-lg text-gray-900 dark:text-white">Sales Trend</CardTitle>
                  <Tabs value={trendPeriod} onValueChange={(v) => setTrendPeriod(v as "daily" | "monthly")}>
                    <TabsList className="h-8">
                      <TabsTrigger value="daily" className="text-xs px-3 h-7">Daily</TabsTrigger>
                      <TabsTrigger value="monthly" className="text-xs px-3 h-7">Monthly</TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>
              </CardHeader>
              <CardContent>
                {trendsLoading ? (
                  <Skeleton className="h-[280px] w-full" />
                ) : trendData.length === 0 ? (
                  <div className="h-[280px] flex items-center justify-center text-gray-400 dark:text-gray-300">
                    No sales trend data available
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height={280}>
                    <AreaChart data={trendData}>
                      <defs>
                        <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3} />
                          <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 11, fill: "#9ca3af" }}
                        tickFormatter={(v) => {
                          try {
                            const d = new Date(v);
                            return trendPeriod === "daily" ? format(d, "dd/MM") : format(d, "MMM yy");
                          } catch {
                            return v;
                          }
                        }}
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: "#9ca3af" }}
                        tickFormatter={(v) => `Rp ${formatCompact(v)}`}
                        width={80}
                      />
                      <Tooltip
                        contentStyle={{ backgroundColor: "#1f2937", border: "none", borderRadius: "8px", color: "#fff", fontSize: 12 }}
                        labelFormatter={(v) => {
                          try { return format(new Date(v), "dd MMM yyyy"); } catch { return v; }
                        }}
                        formatter={(value: number) => [formatCurrency(value), "Revenue"]}
                      />
                      <Area type="monotone" dataKey="revenue" stroke="#3b82f6" strokeWidth={2} fill="url(#colorRevenue)" />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            {/* Top Products */}
            <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
              <CardHeader className="pb-2">
                <CardTitle className="text-lg text-gray-900 dark:text-white">Top 10 Products</CardTitle>
              </CardHeader>
              <CardContent>
                {summaryLoading ? (
                  <Skeleton className="h-[280px] w-full" />
                ) : topProducts.length === 0 ? (
                  <div className="h-[280px] flex items-center justify-center text-gray-400 dark:text-gray-300">
                    No product data available
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height={280}>
                    <BarChart data={topProducts} layout="vertical" margin={{ left: 10, right: 20 }}>
                      <defs>
                        <linearGradient id="barGradient" x1="0" y1="0" x2="1" y2="0">
                          <stop offset="0%" stopColor="#3b82f6" />
                          <stop offset="100%" stopColor="#6366f1" />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
                      <XAxis
                        type="number"
                        tick={{ fontSize: 11, fill: "#9ca3af" }}
                        tickFormatter={(v) => `Rp ${formatCompact(v)}`}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={100}
                        tick={{ fontSize: 11, fill: "#9ca3af" }}
                        tickFormatter={(v) => (v.length > 15 ? v.slice(0, 15) + "…" : v)}
                      />
                      <Tooltip
                        contentStyle={{ backgroundColor: "#1f2937", border: "none", borderRadius: "8px", color: "#fff", fontSize: 12 }}
                        formatter={(value: number) => [formatCurrency(value), "Revenue"]}
                      />
                      <Bar dataKey="revenue" fill="url(#barGradient)" radius={[0, 4, 4, 0]} barSize={18} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Bottom Section */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Sales by Store */}
            <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
              <CardHeader className="pb-2">
                <CardTitle className="text-lg text-gray-900 dark:text-white">Sales by Store</CardTitle>
              </CardHeader>
              <CardContent>
                {summaryLoading ? (
                  <div className="space-y-3">
                    {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
                  </div>
                ) : salesByStore.length === 0 ? (
                  <div className="py-8 text-center text-gray-400 dark:text-gray-300">No store data available</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-gray-100 dark:border-gray-700">
                          <th className="text-left py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Store</th>
                          <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Revenue</th>
                          <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Sales</th>
                          <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {salesByStore.map((store) => {
                          const rev = Number(store.totalRevenue) || 0;
                          const pct = totalStoreRevenue > 0 ? (rev / totalStoreRevenue) * 100 : 0;
                          return (
                            <tr key={store.kodeGudang} className="border-b border-gray-50 dark:border-gray-700/50 hover:bg-gray-50 dark:hover:bg-gray-700/30">
                              <td className="py-2.5 px-2">
                                <p className="font-medium text-gray-900 dark:text-white">{store.namaGudang || store.kodeGudang}</p>
                                <p className="text-xs text-gray-400">{store.kodeGudang}</p>
                              </td>
                              <td className="text-right py-2.5 px-2 font-medium text-gray-900 dark:text-white">{formatCurrency(rev)}</td>
                              <td className="text-right py-2.5 px-2 text-gray-600 dark:text-gray-300">{Number(store.salesCount || 0).toLocaleString("id-ID")}</td>
                              <td className="text-right py-2.5 px-2">
                                <Badge variant="outline" className="text-xs font-medium">{pct.toFixed(1)}%</Badge>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Inventory Alerts */}
            <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
              <CardHeader className="pb-2">
                <CardTitle className="text-lg text-gray-900 dark:text-white">Inventory Alerts</CardTitle>
              </CardHeader>
              <CardContent>
                <Tabs defaultValue="lowStock">
                  <TabsList className="mb-3">
                    <TabsTrigger value="lowStock" className="text-xs">
                      <AlertTriangle className="w-3 h-3 mr-1" />
                      Low Stock
                    </TabsTrigger>
                    <TabsTrigger value="deadStock" className="text-xs">
                      <Archive className="w-3 h-3 mr-1" />
                      Dead Stock
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent value="lowStock">
                    {inventoryLoading ? (
                      <div className="space-y-3">
                        {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
                      </div>
                    ) : !inventory?.lowStockItems?.length ? (
                      <div className="py-8 text-center text-gray-400 dark:text-gray-300">No low stock items</div>
                    ) : (
                      <div className="space-y-2 max-h-[300px] overflow-y-auto">
                        {inventory.lowStockItems.map((item) => (
                          <div key={item.kodeItem} className="flex items-center justify-between p-3 rounded-lg bg-amber-50/50 dark:bg-amber-900/10 border border-amber-100 dark:border-amber-800/30">
                            <div className="min-w-0 flex-1">
                              <p className="font-medium text-gray-900 dark:text-white truncate">{item.namaBarang || item.kodeItem}</p>
                              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                                {item.stores.map((s) => `${s.kodeGudang}: ${s.qty}`).join(" · ")}
                              </p>
                            </div>
                            <Badge variant="outline" className="ml-2 text-amber-700 border-amber-300 bg-amber-100 dark:text-amber-300 dark:border-amber-700 dark:bg-amber-900/40 whitespace-nowrap">
                              {Number(item.totalQty || 0)} units
                            </Badge>
                          </div>
                        ))}
                      </div>
                    )}
                  </TabsContent>

                  <TabsContent value="deadStock">
                    {inventoryLoading ? (
                      <div className="space-y-3">
                        {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
                      </div>
                    ) : !inventory?.deadStock?.length ? (
                      <div className="py-8 text-center text-gray-400 dark:text-gray-300">No dead stock items</div>
                    ) : (
                      <div className="space-y-2 max-h-[300px] overflow-y-auto">
                        {inventory.deadStock.map((item) => (
                          <div key={item.kodeItem} className="flex items-center justify-between p-3 rounded-lg bg-red-50/50 dark:bg-red-900/10 border border-red-100 dark:border-red-800/30">
                            <div className="min-w-0 flex-1">
                              <p className="font-medium text-gray-900 dark:text-white truncate">{item.namaBarang || item.kodeItem}</p>
                              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                                Qty: {Number(item.totalQty || 0).toLocaleString("id-ID")}
                              </p>
                            </div>
                            <Badge variant="outline" className="ml-2 text-red-700 border-red-300 bg-red-100 dark:text-red-300 dark:border-red-700 dark:bg-red-900/40 whitespace-nowrap">
                              {item.daysSinceLastSale}d no sale
                            </Badge>
                          </div>
                        ))}
                      </div>
                    )}
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>
          </div>

          {/* Phase 2: Deep Analytics */}
          <div className="pt-4 border-t border-gray-200 dark:border-gray-700">
            <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-1">Deep Analytics</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">Product performance, inventory efficiency, and growth trends</p>
          </div>

          {/* Monthly Revenue & Growth */}
          <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
            <CardHeader className="pb-2">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-blue-500" />
                <CardTitle className="text-lg text-gray-900 dark:text-white">Monthly Revenue & Growth</CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              {growthLoading ? (
                <Skeleton className="h-[320px] w-full" />
              ) : !salesGrowth?.monthlyGrowth?.length ? (
                <div className="h-[320px] flex items-center justify-center text-gray-400 dark:text-gray-300">
                  No monthly growth data available
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={320}>
                  <BarChart data={salesGrowth.monthlyGrowth} margin={{ top: 20, right: 20, bottom: 5, left: 10 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                    <XAxis
                      dataKey="month"
                      tick={{ fontSize: 11, fill: "#9ca3af" }}
                      tickFormatter={(v) => {
                        try { return format(new Date(v + "-01"), "MMM yy"); } catch { return v; }
                      }}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: "#9ca3af" }}
                      tickFormatter={(v) => `Rp ${formatCompact(v)}`}
                      width={80}
                    />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#1f2937", border: "none", borderRadius: "8px", color: "#fff", fontSize: 12 }}
                      labelFormatter={(v) => {
                        try { return format(new Date(v + "-01"), "MMMM yyyy"); } catch { return v; }
                      }}
                      formatter={(value: number, name: string) => {
                        if (name === "revenue") return [formatCurrency(value), "Revenue"];
                        return [value, name];
                      }}
                    />
                    <ReferenceLine y={0} stroke="#9ca3af" strokeDasharray="3 3" />
                    <Bar dataKey="revenue" fill="#3b82f6" radius={[4, 4, 0, 0]} barSize={40}>
                      <LabelList
                        dataKey="revenueGrowth"
                        position="top"
                        formatter={(v: number) => v !== null && v !== undefined ? `${v > 0 ? '+' : ''}${Number(v).toFixed(1)}%` : ''}
                        style={{ fontSize: 10, fontWeight: 600 }}
                        fill="#9ca3af"
                      />
                      {salesGrowth.monthlyGrowth.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.revenueGrowth >= 0 ? "#3b82f6" : "#ef4444"} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>

          {/* Payment Methods + Day of Week */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Payment Methods */}
            <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
              <CardHeader className="pb-2">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-5 h-5 text-purple-500" />
                  <CardTitle className="text-lg text-gray-900 dark:text-white">Payment Methods</CardTitle>
                </div>
              </CardHeader>
              <CardContent>
                {growthLoading ? (
                  <div className="space-y-3">
                    {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
                  </div>
                ) : !salesGrowth?.paymentMethodBreakdown?.length ? (
                  <div className="py-8 text-center text-gray-400 dark:text-gray-300">No payment method data available</div>
                ) : (
                  <div className="space-y-3">
                    {salesGrowth.paymentMethodBreakdown.map((pm) => (
                      <div key={pm.paymentMethod} className="flex items-center justify-between p-3 rounded-lg bg-gray-50 dark:bg-gray-700/30 border border-gray-100 dark:border-gray-700">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-gray-900 dark:text-white text-sm">{pm.paymentMethod || 'Unknown'}</p>
                          <div className="flex items-center gap-2 mt-1">
                            <div className="flex-1 h-2 bg-gray-200 dark:bg-gray-600 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-purple-500 rounded-full transition-all"
                                style={{ width: `${Math.min(Number(pm.percentage) || 0, 100)}%` }}
                              />
                            </div>
                          </div>
                        </div>
                        <div className="ml-3 text-right shrink-0">
                          <p className="font-medium text-gray-900 dark:text-white text-sm">{formatCurrency(Number(pm.totalRevenue) || 0)}</p>
                          <Badge variant="outline" className="text-xs font-medium mt-0.5">{Number(pm.percentage || 0).toFixed(1)}%</Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Sales by Day of Week */}
            <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
              <CardHeader className="pb-2">
                <div className="flex items-center gap-2">
                  <Calendar className="w-5 h-5 text-indigo-500" />
                  <CardTitle className="text-lg text-gray-900 dark:text-white">Sales by Day of Week</CardTitle>
                </div>
              </CardHeader>
              <CardContent>
                {growthLoading ? (
                  <Skeleton className="h-[280px] w-full" />
                ) : !salesGrowth?.hourlyPattern?.length ? (
                  <div className="h-[280px] flex items-center justify-center text-gray-400 dark:text-gray-300">
                    No day-of-week data available
                  </div>
                ) : (() => {
                  const dayData = salesGrowth.hourlyPattern.map((d) => ({
                    day: DAY_NAMES[d.dayOfWeek] || `Day ${d.dayOfWeek}`,
                    salesCount: Number(d.salesCount) || 0,
                    dayOfWeek: d.dayOfWeek,
                  }));
                  const maxSales = Math.max(...dayData.map((d) => d.salesCount));
                  return (
                    <ResponsiveContainer width="100%" height={280}>
                      <BarChart data={dayData} margin={{ top: 10, right: 10, bottom: 5, left: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                        <XAxis dataKey="day" tick={{ fontSize: 12, fill: "#9ca3af" }} />
                        <YAxis tick={{ fontSize: 11, fill: "#9ca3af" }} />
                        <Tooltip
                          contentStyle={{ backgroundColor: "#1f2937", border: "none", borderRadius: "8px", color: "#fff", fontSize: 12 }}
                          formatter={(value: number) => [value.toLocaleString("id-ID"), "Sales"]}
                        />
                        <Bar dataKey="salesCount" radius={[4, 4, 0, 0]} barSize={32}>
                          {dayData.map((entry, index) => (
                            <Cell
                              key={`cell-dow-${index}`}
                              fill={entry.salesCount === maxSales ? "#6366f1" : "#93c5fd"}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  );
                })()}
              </CardContent>
            </Card>
          </div>

          {/* Product Performance + Inventory Turnover */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Product Performance */}
            <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ArrowUpRight className="w-5 h-5 text-green-500" />
                    <CardTitle className="text-lg text-gray-900 dark:text-white">Product Performance</CardTitle>
                  </div>
                  <Select value={perfPeriod} onValueChange={setPerfPeriod}>
                    <SelectTrigger className="w-36 h-8 text-xs bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="thisMonth">This Month</SelectItem>
                      <SelectItem value="lastMonth">Last Month</SelectItem>
                      <SelectItem value="last3Months">Last 3 Months</SelectItem>
                      <SelectItem value="last6Months">Last 6 Months</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </CardHeader>
              <CardContent>
                {perfLoading ? (
                  <div className="space-y-3">
                    {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
                  </div>
                ) : !productPerf?.bestProducts?.length ? (
                  <div className="py-8 text-center text-gray-400 dark:text-gray-300">No product performance data available</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-gray-100 dark:border-gray-700">
                          <th className="text-left py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Product</th>
                          <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Revenue</th>
                          <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Sales</th>
                          <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Avg Price</th>
                          <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Share</th>
                        </tr>
                      </thead>
                      <tbody>
                        {productPerf.bestProducts.map((p, idx) => (
                          <tr key={p.kodeItem} className="border-b border-gray-50 dark:border-gray-700/50 hover:bg-gray-50 dark:hover:bg-gray-700/30">
                            <td className="py-2.5 px-2">
                              <p className="font-medium text-gray-900 dark:text-white truncate max-w-[140px]">{p.namaItem || p.kodeItem}</p>
                              <p className="text-xs text-gray-400">{p.kodeItem}</p>
                            </td>
                            <td className="text-right py-2.5 px-2 font-medium text-gray-900 dark:text-white">{formatCurrency(Number(p.totalRevenue) || 0)}</td>
                            <td className="text-right py-2.5 px-2 text-gray-600 dark:text-gray-300">{Number(p.salesCount || 0).toLocaleString("id-ID")}</td>
                            <td className="text-right py-2.5 px-2 text-gray-600 dark:text-gray-300">{formatCurrency(Number(p.avgPrice) || 0)}</td>
                            <td className="text-right py-2.5 px-2">
                              <Badge variant="outline" className="text-xs font-medium">{Number(p.revenueShare || 0).toFixed(1)}%</Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Inventory Turnover */}
            <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
              <CardHeader className="pb-2">
                <div className="flex items-center gap-2">
                  <Repeat className="w-5 h-5 text-teal-500" />
                  <CardTitle className="text-lg text-gray-900 dark:text-white">Inventory Turnover</CardTitle>
                </div>
              </CardHeader>
              <CardContent>
                {turnoverLoading ? (
                  <div className="space-y-3">
                    <Skeleton className="h-16 w-full" />
                    {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
                  </div>
                ) : !turnover ? (
                  <div className="py-8 text-center text-gray-400 dark:text-gray-300">No inventory turnover data available</div>
                ) : (
                  <div className="space-y-4">
                    <div className="text-center p-4 rounded-lg bg-gray-50 dark:bg-gray-700/30 border border-gray-100 dark:border-gray-700">
                      <p className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">Overall Turnover Ratio</p>
                      <p className={cn(
                        "text-3xl font-bold",
                        Number(turnover.overallTurnover) > 1 ? "text-green-600 dark:text-green-300" :
                        Number(turnover.overallTurnover) >= 0.5 ? "text-amber-600 dark:text-amber-400" :
                        "text-red-600 dark:text-red-300"
                      )}>
                        {Number(turnover.overallTurnover || 0).toFixed(2)}x
                      </p>
                    </div>

                    {turnover.byStore?.length > 0 && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-gray-100 dark:border-gray-700">
                              <th className="text-left py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Store</th>
                              <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Sold (90d)</th>
                              <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Stock</th>
                              <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Turnover</th>
                            </tr>
                          </thead>
                          <tbody>
                            {turnover.byStore.map((s) => {
                              const ratio = Number(s.turnoverRatio) || 0;
                              return (
                                <tr key={s.kodeGudang} className="border-b border-gray-50 dark:border-gray-700/50 hover:bg-gray-50 dark:hover:bg-gray-700/30">
                                  <td className="py-2.5 px-2">
                                    <p className="font-medium text-gray-900 dark:text-white">{s.namaGudang || s.kodeGudang}</p>
                                    <p className="text-xs text-gray-400">{s.kodeGudang}</p>
                                  </td>
                                  <td className="text-right py-2.5 px-2 text-gray-600 dark:text-gray-300">{Number(s.totalSold || 0).toLocaleString("id-ID")}</td>
                                  <td className="text-right py-2.5 px-2 text-gray-600 dark:text-gray-300">{Number(s.totalStock || 0).toLocaleString("id-ID")}</td>
                                  <td className="text-right py-2.5 px-2">
                                    <Badge variant="outline" className={cn(
                                      "text-xs font-medium",
                                      ratio > 1 ? "text-green-600 border-green-200 bg-green-50 dark:text-green-300 dark:border-green-800 dark:bg-green-900/30" :
                                      ratio >= 0.5 ? "text-amber-600 border-amber-200 bg-amber-50 dark:text-amber-400 dark:border-amber-800 dark:bg-amber-900/30" :
                                      "text-red-600 border-red-200 bg-red-50 dark:text-red-300 dark:border-red-800 dark:bg-red-900/30"
                                    )}>
                                      {ratio.toFixed(2)}x
                                    </Badge>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Phase 3: Predictive Analytics */}
          <div className="pt-4 border-t border-gray-200 dark:border-gray-700">
            <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-1">Predictive Analytics</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">Sales forecasting, restock intelligence, and ABC classification</p>
          </div>

          {/* Sales Forecast */}
          <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
            <CardHeader className="pb-2">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-green-500" />
                <CardTitle className="text-lg text-gray-900 dark:text-white">Sales Forecast</CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              {forecastLoading ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-20 w-full" />)}
                  </div>
                  <Skeleton className="h-[320px] w-full" />
                </div>
              ) : !forecastData ? (
                <div className="h-[320px] flex items-center justify-center text-gray-400 dark:text-gray-300">
                  No forecast data available
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="p-4 rounded-lg bg-gray-50 dark:bg-gray-700/30 border border-gray-100 dark:border-gray-700">
                      <p className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">7-Day Avg Revenue</p>
                      <p className="text-xl font-bold text-gray-900 dark:text-white">{formatCurrency(forecastData.movingAverages?.avg7DayRevenue || 0)}</p>
                    </div>
                    <div className="p-4 rounded-lg bg-gray-50 dark:bg-gray-700/30 border border-gray-100 dark:border-gray-700">
                      <p className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">30-Day Avg Revenue</p>
                      <p className="text-xl font-bold text-gray-900 dark:text-white">{formatCurrency(forecastData.movingAverages?.avg30DayRevenue || 0)}</p>
                    </div>
                    <div className="p-4 rounded-lg bg-gray-50 dark:bg-gray-700/30 border border-gray-100 dark:border-gray-700">
                      <p className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">Projected Monthly</p>
                      <p className="text-xl font-bold text-gray-900 dark:text-white">{formatCurrency(forecastData.projections?.monthlyRevenue || 0)}</p>
                    </div>
                    <div className="p-4 rounded-lg bg-gray-50 dark:bg-gray-700/30 border border-gray-100 dark:border-gray-700">
                      <p className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">Trend</p>
                      <div className="flex items-center gap-1">
                        {forecastData.trend?.direction === 'up' ? (
                          <TrendingUp className="w-5 h-5 text-green-500" />
                        ) : (
                          <TrendingDown className="w-5 h-5 text-red-500" />
                        )}
                        <p className={cn(
                          "text-xl font-bold",
                          forecastData.trend?.direction === 'up' ? "text-green-600 dark:text-green-300" : "text-red-600 dark:text-red-300"
                        )}>
                          {forecastData.trend?.percentage !== undefined ? `${forecastData.trend.percentage > 0 ? '+' : ''}${Number(forecastData.trend.percentage).toFixed(1)}%` : 'N/A'}
                        </p>
                      </div>
                    </div>
                  </div>

                  {(() => {
                    const historicalData = (forecastData.dailySales || []).map(d => ({
                      date: d.date,
                      actual: Number(d.revenue) || 0,
                      forecast: null as number | null,
                    }));
                    const forecastChartData = (forecastData.forecast || []).map(d => ({
                      date: d.date,
                      actual: null as number | null,
                      forecast: Number(d.projectedRevenue) || 0,
                    }));
                    const lastHistorical = historicalData.length > 0 ? historicalData[historicalData.length - 1] : null;
                    if (lastHistorical && forecastChartData.length > 0) {
                      forecastChartData[0] = { ...forecastChartData[0], actual: lastHistorical.actual };
                    }
                    const combined = [...historicalData, ...forecastChartData];

                    return combined.length === 0 ? (
                      <div className="h-[320px] flex items-center justify-center text-gray-400 dark:text-gray-300">
                        No chart data available
                      </div>
                    ) : (
                      <ResponsiveContainer width="100%" height={320}>
                        <AreaChart data={combined} margin={{ top: 10, right: 20, bottom: 5, left: 10 }}>
                          <defs>
                            <linearGradient id="colorActual" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#22c55e" stopOpacity={0.3} />
                              <stop offset="95%" stopColor="#22c55e" stopOpacity={0} />
                            </linearGradient>
                            <linearGradient id="colorForecast" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.2} />
                              <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                          <XAxis
                            dataKey="date"
                            tick={{ fontSize: 11, fill: "#9ca3af" }}
                            tickFormatter={(v) => {
                              try { return format(new Date(v), "dd/MM"); } catch { return v; }
                            }}
                          />
                          <YAxis
                            tick={{ fontSize: 11, fill: "#9ca3af" }}
                            tickFormatter={(v) => `Rp ${formatCompact(v)}`}
                            width={80}
                          />
                          <Tooltip
                            contentStyle={{ backgroundColor: "#1f2937", border: "none", borderRadius: "8px", color: "#fff", fontSize: 12 }}
                            labelFormatter={(v) => {
                              try { return format(new Date(v), "dd MMM yyyy"); } catch { return v; }
                            }}
                            formatter={(value: number, name: string) => [formatCurrency(value), name === "actual" ? "Actual Revenue" : "Projected Revenue"]}
                          />
                          <Area type="monotone" dataKey="actual" stroke="#22c55e" strokeWidth={2} fill="url(#colorActual)" connectNulls={false} />
                          <Area type="monotone" dataKey="forecast" stroke="#3b82f6" strokeWidth={2} strokeDasharray="5 5" fill="url(#colorForecast)" connectNulls={false} />
                        </AreaChart>
                      </ResponsiveContainer>
                    );
                  })()}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Smart Restock Suggestions */}
          <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Package className="w-5 h-5 text-orange-500" />
                  <CardTitle className="text-lg text-gray-900 dark:text-white">Smart Restock Suggestions</CardTitle>
                </div>
                {restockData?.summary && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge className="bg-red-100 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-300 dark:border-red-800">{restockData.summary.critical} Critical</Badge>
                    <Badge className="bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-800">{restockData.summary.warning} Warning</Badge>
                    <Badge className="bg-green-100 text-green-700 border-green-200 dark:bg-green-900/30 dark:text-green-300 dark:border-green-800">{restockData.summary.normal} Normal</Badge>
                    <Badge className="bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-800">{restockData.summary.overstocked} Overstocked</Badge>
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {restockLoading ? (
                <div className="space-y-3">
                  {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
                </div>
              ) : !restockData?.suggestions?.length ? (
                <div className="py-8 text-center text-gray-400 dark:text-gray-300">No restock suggestions available</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-100 dark:border-gray-700">
                        <th className="text-left py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Item</th>
                        <th className="text-left py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Category</th>
                        <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">30d Sales</th>
                        <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Daily Velocity</th>
                        <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Current Stock</th>
                        <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Days of Stock</th>
                        <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Restock Qty</th>
                        <th className="text-center py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Urgency</th>
                      </tr>
                    </thead>
                    <tbody>
                      {restockData.suggestions.map((item) => (
                        <tr key={item.kodeItem} className="border-b border-gray-50 dark:border-gray-700/50 hover:bg-gray-50 dark:hover:bg-gray-700/30">
                          <td className="py-2.5 px-2">
                            <p className="font-medium text-gray-900 dark:text-white truncate max-w-[160px]">{item.namaItem || item.kodeItem}</p>
                            <p className="text-xs text-gray-400">{item.kodeItem}</p>
                          </td>
                          <td className="py-2.5 px-2 text-gray-600 dark:text-gray-300 text-xs">{item.kelompok || '-'}</td>
                          <td className="text-right py-2.5 px-2 text-gray-600 dark:text-gray-300">{Number(item.totalSold30d || 0).toLocaleString("id-ID")}</td>
                          <td className="text-right py-2.5 px-2 text-gray-600 dark:text-gray-300">{Number(item.dailyVelocity || 0).toFixed(1)}</td>
                          <td className="text-right py-2.5 px-2 text-gray-600 dark:text-gray-300">{Number(item.currentStock || 0).toLocaleString("id-ID")}</td>
                          <td className="text-right py-2.5 px-2 text-gray-600 dark:text-gray-300">{Number(item.daysOfStock || 0).toFixed(0)}</td>
                          <td className="text-right py-2.5 px-2 font-medium text-gray-900 dark:text-white">{Number(item.restockQty || 0).toLocaleString("id-ID")}</td>
                          <td className="text-center py-2.5 px-2">
                            <Badge variant="outline" className={cn(
                              "text-xs font-medium capitalize",
                              item.urgency === 'critical' && "text-red-700 border-red-300 bg-red-100 dark:text-red-300 dark:border-red-700 dark:bg-red-900/40",
                              item.urgency === 'warning' && "text-amber-700 border-amber-300 bg-amber-100 dark:text-amber-300 dark:border-amber-700 dark:bg-amber-900/40",
                              item.urgency === 'normal' && "text-green-700 border-green-300 bg-green-100 dark:text-green-300 dark:border-green-700 dark:bg-green-900/40",
                              item.urgency === 'overstocked' && "text-blue-700 border-blue-300 bg-blue-100 dark:text-blue-300 dark:border-blue-700 dark:bg-blue-900/40",
                            )}>
                              {item.urgency}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* ABC Analysis */}
          <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-sm">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-5 h-5 text-indigo-500" />
                  <CardTitle className="text-lg text-gray-900 dark:text-white">ABC Analysis</CardTitle>
                </div>
                <Select value={abcPeriod} onValueChange={setAbcPeriod}>
                  <SelectTrigger className="w-36 h-8 text-xs bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="30d">Last 30 Days</SelectItem>
                    <SelectItem value="90d">Last 90 Days</SelectItem>
                    <SelectItem value="180d">Last 180 Days</SelectItem>
                    <SelectItem value="all">All Time</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              {abcLoading ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-4">
                    {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-24 w-full" />)}
                  </div>
                  <Skeleton className="h-[200px] w-full" />
                  <div className="space-y-3">
                    {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
                  </div>
                </div>
              ) : !abcData ? (
                <div className="py-8 text-center text-gray-400 dark:text-gray-300">No ABC analysis data available</div>
              ) : (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="p-4 rounded-lg bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800">
                      <div className="flex items-center justify-between mb-2">
                        <Badge className="bg-green-700 text-white">Class A</Badge>
                        <span className="text-xs text-green-600 dark:text-green-300 font-medium">{Number(abcData.distribution?.A?.percentage || 0).toFixed(1)}% revenue</span>
                      </div>
                      <p className="text-2xl font-bold text-green-700 dark:text-green-300">{abcData.distribution?.A?.count || 0} items</p>
                      <p className="text-sm text-green-600 dark:text-green-300 mt-1">{formatCurrency(abcData.distribution?.A?.revenue || 0)}</p>
                    </div>
                    <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800">
                      <div className="flex items-center justify-between mb-2">
                        <Badge className="bg-amber-800 text-white">Class B</Badge>
                        <span className="text-xs text-amber-600 dark:text-amber-400 font-medium">{Number(abcData.distribution?.B?.percentage || 0).toFixed(1)}% revenue</span>
                      </div>
                      <p className="text-2xl font-bold text-amber-700 dark:text-amber-300">{abcData.distribution?.B?.count || 0} items</p>
                      <p className="text-sm text-amber-600 dark:text-amber-400 mt-1">{formatCurrency(abcData.distribution?.B?.revenue || 0)}</p>
                    </div>
                    <div className="p-4 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800">
                      <div className="flex items-center justify-between mb-2">
                        <Badge className="bg-red-700 text-white">Class C</Badge>
                        <span className="text-xs text-red-600 dark:text-red-300 font-medium">{Number(abcData.distribution?.C?.percentage || 0).toFixed(1)}% revenue</span>
                      </div>
                      <p className="text-2xl font-bold text-red-700 dark:text-red-300">{abcData.distribution?.C?.count || 0} items</p>
                      <p className="text-sm text-red-600 dark:text-red-300 mt-1">{formatCurrency(abcData.distribution?.C?.revenue || 0)}</p>
                    </div>
                  </div>

                  {abcData.distribution && (
                    <ResponsiveContainer width="100%" height={120}>
                      <BarChart
                        data={[
                          { name: 'A', revenue: Number(abcData.distribution.A?.revenue || 0), fill: '#22c55e' },
                          { name: 'B', revenue: Number(abcData.distribution.B?.revenue || 0), fill: '#f59e0b' },
                          { name: 'C', revenue: Number(abcData.distribution.C?.revenue || 0), fill: '#ef4444' },
                        ]}
                        layout="vertical"
                        margin={{ left: 10, right: 20 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
                        <XAxis type="number" tick={{ fontSize: 11, fill: "#9ca3af" }} tickFormatter={(v) => `Rp ${formatCompact(v)}`} />
                        <YAxis type="category" dataKey="name" width={30} tick={{ fontSize: 12, fill: "#9ca3af", fontWeight: 600 }} />
                        <Tooltip
                          contentStyle={{ backgroundColor: "#1f2937", border: "none", borderRadius: "8px", color: "#fff", fontSize: 12 }}
                          formatter={(value: number) => [formatCurrency(value), "Revenue"]}
                        />
                        <Bar dataKey="revenue" radius={[0, 4, 4, 0]} barSize={24}>
                          {[
                            { name: 'A', revenue: Number(abcData.distribution.A?.revenue || 0), fill: '#22c55e' },
                            { name: 'B', revenue: Number(abcData.distribution.B?.revenue || 0), fill: '#f59e0b' },
                            { name: 'C', revenue: Number(abcData.distribution.C?.revenue || 0), fill: '#ef4444' },
                          ].map((entry, index) => (
                            <Cell key={`abc-cell-${index}`} fill={entry.fill} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  )}

                  {abcData.items?.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-gray-100 dark:border-gray-700">
                            <th className="text-left py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Item</th>
                            <th className="text-left py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Category</th>
                            <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Revenue</th>
                            <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Units Sold</th>
                            <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Revenue Share %</th>
                            <th className="text-right py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Cumulative %</th>
                            <th className="text-center py-2 px-2 font-medium text-gray-500 dark:text-gray-400">Class</th>
                          </tr>
                        </thead>
                        <tbody>
                          {abcData.items.slice(0, 50).map((item) => (
                            <tr key={item.kodeItem} className="border-b border-gray-50 dark:border-gray-700/50 hover:bg-gray-50 dark:hover:bg-gray-700/30">
                              <td className="py-2.5 px-2">
                                <p className="font-medium text-gray-900 dark:text-white truncate max-w-[160px]">{item.namaItem || item.kodeItem}</p>
                                <p className="text-xs text-gray-400">{item.kodeItem}</p>
                              </td>
                              <td className="py-2.5 px-2 text-gray-600 dark:text-gray-300 text-xs">{item.kelompok || '-'}</td>
                              <td className="text-right py-2.5 px-2 font-medium text-gray-900 dark:text-white">{formatCurrency(Number(item.totalRevenue) || 0)}</td>
                              <td className="text-right py-2.5 px-2 text-gray-600 dark:text-gray-300">{Number(item.unitsSold || 0).toLocaleString("id-ID")}</td>
                              <td className="text-right py-2.5 px-2 text-gray-600 dark:text-gray-300">{Number(item.revenueShare || 0).toFixed(2)}%</td>
                              <td className="text-right py-2.5 px-2 text-gray-600 dark:text-gray-300">{Number(item.cumulativePercentage || 0).toFixed(1)}%</td>
                              <td className="text-center py-2.5 px-2">
                                <Badge variant="outline" className={cn(
                                  "text-xs font-bold",
                                  item.classification === 'A' && "text-green-700 border-green-300 bg-green-100 dark:text-green-300 dark:border-green-700 dark:bg-green-900/40",
                                  item.classification === 'B' && "text-amber-700 border-amber-300 bg-amber-100 dark:text-amber-300 dark:border-amber-700 dark:bg-amber-900/40",
                                  item.classification === 'C' && "text-red-700 border-red-300 bg-red-100 dark:text-red-300 dark:border-red-700 dark:bg-red-900/40",
                                )}>
                                  {item.classification}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Financial Accountability */}
          <Card className="bg-white/80 dark:bg-gray-900/80 backdrop-blur-xl border-white/20 dark:border-gray-800/50 shadow-lg">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <DollarSign className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                  <CardTitle className="text-lg text-gray-900 dark:text-white">Financial Accountability</CardTitle>
                </div>
                <Select value={financialPeriod} onValueChange={setFinancialPeriod}>
                  <SelectTrigger className="w-28 h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="7d">7 Days</SelectItem>
                    <SelectItem value="30d">30 Days</SelectItem>
                    <SelectItem value="90d">90 Days</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              {financialLoading ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-20" />)}
                  </div>
                  <Skeleton className="h-48" />
                </div>
              ) : financialData ? (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                    <div className="p-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg">
                      <p className="text-xs text-gray-500 dark:text-gray-400">Gross Sales</p>
                      <p className="text-sm font-bold text-gray-900 dark:text-white">{formatCompact(financialData.grossSales)}</p>
                    </div>
                    <div className="p-3 bg-amber-50 dark:bg-amber-900/20 rounded-lg">
                      <p className="text-xs text-gray-500 dark:text-gray-400">Total Margin</p>
                      <p className="text-sm font-bold text-amber-600 dark:text-amber-400">-{formatCompact(financialData.totalMargin)}</p>
                    </div>
                    {financialData.totalAdditionalFee > 0 && (
                      <div className="p-3 bg-orange-50 dark:bg-orange-900/20 rounded-lg">
                        <p className="text-xs text-gray-500 dark:text-gray-400">Additional Fees</p>
                        <p className="text-sm font-bold text-orange-600 dark:text-orange-400">-{formatCompact(financialData.totalAdditionalFee)}</p>
                      </div>
                    )}
                    <div className="p-3 bg-emerald-50 dark:bg-emerald-900/20 rounded-lg">
                      <p className="text-xs text-gray-500 dark:text-gray-400">Nett Receivable</p>
                      <p className="text-sm font-bold text-emerald-600 dark:text-emerald-400">{formatCompact(financialData.totalNettReceivable)}</p>
                    </div>
                    <div className="p-3 bg-green-50 dark:bg-green-900/20 rounded-lg">
                      <p className="text-xs text-gray-500 dark:text-gray-400">Payments Received</p>
                      <p className="text-sm font-bold text-green-600 dark:text-green-300">{formatCompact(financialData.totalPayments)}</p>
                    </div>
                    <div className={`p-3 rounded-lg ${financialData.outstandingBalance > 0 ? 'bg-red-50 dark:bg-red-900/20' : 'bg-green-50 dark:bg-green-900/20'}`}>
                      <p className="text-xs text-gray-500 dark:text-gray-400">Outstanding</p>
                      <p className={`text-sm font-bold ${financialData.outstandingBalance > 0 ? 'text-red-600 dark:text-red-300' : 'text-green-600 dark:text-green-300'}`}>
                        {formatCompact(financialData.outstandingBalance)}
                      </p>
                    </div>
                  </div>

                  {financialData.grossSales > 0 && (
                    <div className="h-8 bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden flex">
                      <div
                        className="bg-amber-500 h-full flex items-center justify-center text-[10px] font-bold text-white"
                        style={{ width: `${(financialData.totalMargin / financialData.grossSales) * 100}%` }}
                        title={`Margin: ${((financialData.totalMargin / financialData.grossSales) * 100).toFixed(1)}%`}
                      >
                        {((financialData.totalMargin / financialData.grossSales) * 100) > 5 && 'Margin'}
                      </div>
                      {financialData.totalAdditionalFee > 0 && (
                        <div
                          className="bg-orange-400 h-full flex items-center justify-center text-[10px] font-bold text-white"
                          style={{ width: `${(financialData.totalAdditionalFee / financialData.grossSales) * 100}%` }}
                          title={`Fees: ${((financialData.totalAdditionalFee / financialData.grossSales) * 100).toFixed(1)}%`}
                        >
                          {((financialData.totalAdditionalFee / financialData.grossSales) * 100) > 3 && 'Fees'}
                        </div>
                      )}
                      <div
                        className="bg-emerald-500 h-full flex items-center justify-center text-[10px] font-bold text-white flex-1"
                        title={`Net: ${((financialData.totalNettReceivable / financialData.grossSales) * 100).toFixed(1)}%`}
                      >
                        Net Revenue
                      </div>
                    </div>
                  )}

                  {financialData.customers.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-gray-200 dark:border-gray-700">
                            <th className="text-left py-2 px-3 text-xs font-medium text-gray-500 dark:text-gray-400">Customer</th>
                            <th className="text-right py-2 px-3 text-xs font-medium text-gray-500 dark:text-gray-400">Gross Sales</th>
                            <th className="text-right py-2 px-3 text-xs font-medium text-gray-500 dark:text-gray-400">Margin</th>
                            <th className="text-right py-2 px-3 text-xs font-medium text-gray-500 dark:text-gray-400">Fees</th>
                            <th className="text-right py-2 px-3 text-xs font-medium text-gray-500 dark:text-gray-400">Nett Receivable</th>
                            <th className="text-right py-2 px-3 text-xs font-medium text-gray-500 dark:text-gray-400">Txns</th>
                          </tr>
                        </thead>
                        <tbody>
                          {financialData.customers.map((c, i) => (
                            <tr key={i} className="border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/30">
                              <td className="py-2 px-3 font-medium text-gray-900 dark:text-white">{c.customerName}</td>
                              <td className="py-2 px-3 text-right font-mono text-gray-700 dark:text-gray-300">{formatCurrency(c.grossSales)}</td>
                              <td className="py-2 px-3 text-right font-mono text-amber-600 dark:text-amber-400">
                                -{formatCurrency(c.marginAmount)}
                                <span className="text-xs text-gray-400 ml-1">({c.marginPercent}%)</span>
                              </td>
                              <td className="py-2 px-3 text-right font-mono text-orange-600 dark:text-orange-400">
                                {c.additionalFeeAmount > 0 ? (
                                  <>-{formatCurrency(c.additionalFeeAmount)} <span className="text-xs text-gray-400 ml-1">({c.additionalFeePercent}%)</span></>
                                ) : '-'}
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">{formatCurrency(c.nettReceivable)}</td>
                              <td className="py-2 px-3 text-right text-gray-500 dark:text-gray-400">{c.transactions}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="border-t-2 border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-800/30">
                            <td className="py-2 px-3 font-bold text-gray-900 dark:text-white">Total</td>
                            <td className="py-2 px-3 text-right font-mono font-bold text-gray-900 dark:text-white">{formatCurrency(financialData.grossSales)}</td>
                            <td className="py-2 px-3 text-right font-mono font-bold text-amber-600 dark:text-amber-400">-{formatCurrency(financialData.totalMargin)}</td>
                            <td className="py-2 px-3 text-right font-mono font-bold text-orange-600 dark:text-orange-400">{financialData.totalAdditionalFee > 0 ? `-${formatCurrency(financialData.totalAdditionalFee)}` : '-'}</td>
                            <td className="py-2 px-3 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">{formatCurrency(financialData.totalNettReceivable)}</td>
                            <td className="py-2 px-3 text-right font-bold text-gray-500 dark:text-gray-400">{financialData.transactionCount}</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-center text-gray-500 dark:text-gray-400 py-8">No financial data available</p>
              )}
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
