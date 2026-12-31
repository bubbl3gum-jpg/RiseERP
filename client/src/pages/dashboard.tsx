import { storeDate } from "@/lib/store-date";
import { useLocation } from "wouter";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useStoreAuth } from "@/hooks/useStoreAuth";
import { useSidebar } from "@/hooks/useSidebar";
import { useGlobalStore } from "@/hooks/useGlobalStore";
import { useToast } from "@/hooks/use-toast";
import { isUnauthorizedError } from "@/lib/authUtils";
import { Sidebar } from "@/components/sidebar";
import { SalesEntryModal } from "@/components/sales-entry-modal";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Check, ChevronsUpDown, DollarSign, Package, Clock, Plus, ArrowRightLeft, Calculator, ShoppingCart, Upload, FileText, CheckCircle, XCircle, Loader2, MapPin, Calendar } from "lucide-react";
import { format } from "date-fns";
import { cn } from "@/lib/utils";

// Types for better type safety
interface Store {
  kodeGudang: string;
  namaGudang: string;
  jenisGudang?: string;
}

interface Metrics {
  todaySales?: number;
  salesCount?: number;
  pendingSettlements?: number;
  lowStockItems?: number;
  activeTransfers?: number;
}

interface SalesItem {
  penjualanId?: number;
  kodeGudang?: string;
  kodeItem: string;
  tanggal?: string;
  serialNumber?: string;
  finalPrice?: number;
  discByAmount?: string;
  notes?: string;
  quantity?: number;
  qty?: number;
}

interface ImportJob {
  id: string;
  status: 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';
  tableName: string;
  fileName: string;
  progress: {
    current: number;
    total: number;
    stage: string;
    throughputRps?: number;
  };
  result?: {
    newRecords: number;
    updatedRecords: number;
    totalRecords: number;
    errorRecords: number;
  };
  error?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
}

export default function Dashboard() {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const { user, isLoading } = useStoreAuth();
  const { isExpanded } = useSidebar();
  const { selectedStore: globalSelectedStore, setSelectedStore: setGlobalSelectedStore, effectiveStoreId, scopeType, allowedStoreFilter } = useGlobalStore();
  
  const selectedStore = scopeType === 'own' ? effectiveStoreId : (scopeType === 'assigned' ? globalSelectedStore : globalSelectedStore);
  const setSelectedStore = scopeType === 'own' ? (() => {}) : setGlobalSelectedStore;
  const [showSalesModal, setShowSalesModal] = useState(false);
  const [storeDropdownOpen, setStoreDropdownOpen] = useState(false);

  // Redirect to home if not authenticated
  useEffect(() => {
    if (!isLoading && !user) {
      toast({
        title: "Unauthorized",
        description: "You are logged out. Logging in again...",
        variant: "destructive",
      });
      setTimeout(() => {
        window.location.replace("/api/login");
      }, 500);
      return;
    }
  }, [user, isLoading, toast]);

  // API Queries with proper typing
  const { data: stores = [], isLoading: storesLoading } = useQuery<Store[]>({
    queryKey: ["/api/stores"],
    retry: false,
  });

  const { data: metrics, isLoading: metricsLoading, error: metricsError } = useQuery<Metrics>({
    queryKey: ["/api/dashboard/metrics", { store: selectedStore }],
    queryFn: async () => {
      const token = localStorage.getItem('accessToken');
      const headers: HeadersInit = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const params = new URLSearchParams();
      params.append('kode_gudang', selectedStore);
      params.append('day', storeDate());
      const res = await fetch(`/api/dashboard/metrics?${params}`, { credentials: 'include', headers });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    enabled: !!selectedStore,
    retry: false,
  });

  const { data: recentSales = [], isLoading: salesLoading, isError: salesError } = useQuery<SalesItem[]>({
    queryKey: ["/api/sales", { store: selectedStore }],
    queryFn: async () => {
      const token = localStorage.getItem('accessToken');
      const headers: HeadersInit = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const params = new URLSearchParams();
      if (selectedStore && selectedStore !== 'ALL_STORE') {
        params.append('kode_gudang', selectedStore);
      }
      const res = await fetch(`/api/sales?${params}`, { credentials: 'include', headers });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    enabled: !!selectedStore,
    retry: false,
  });

  // Get recent import jobs
  const { data: importJobs = [], isLoading: importsLoading, error: importsError } = useQuery<ImportJob[]>({
    queryKey: ["/api/import/jobs"],
    retry: false,
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
    staleTime: 30000,
  });

  // Recent Transfers
  const { data: allTransfers = [], isLoading: transfersLoading, isError: transfersError } = useQuery<any[]>({
    queryKey: ["/api/transfers"],
    retry: false,
  });

  // Virtual Inventory Summary
  const { data: virtualInventory, isLoading: inventoryLoading, isError: inventoryError } = useQuery<{ qty: number }[]>({
    queryKey: ["/api/virtual-inventory", { store: selectedStore }],
    queryFn: async () => {
      const token = localStorage.getItem('accessToken');
      const headers: HeadersInit = {};
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      const res = await fetch(`/api/virtual-inventory?store=${encodeURIComponent(selectedStore)}`, {
        credentials: 'include',
        headers,
      });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    enabled: !!selectedStore,
    retry: false,
  });

  // Active Bazars
  const { data: activeBazars = [], isLoading: bazarsLoading } = useQuery<any[]>({
    queryKey: ["/api/bazars/active"],
    retry: false,
    enabled: scopeType === 'all',
  });

  // Recent Settlements
  const { data: allSettlements = [], isLoading: settlementsLoading, isError: settlementsError } = useQuery<any[]>({
    queryKey: ["/api/settlements"],
    retry: false,
  });

  useEffect(() => {
    if (metricsError && isUnauthorizedError(metricsError as Error)) {
      toast({
        title: "Unauthorized",
        description: "You are logged out. Logging in again...",
        variant: "destructive",
      });
      setTimeout(() => {
        window.location.replace("/api/login");
      }, 500);
      return;
    }
  }, [metricsError, toast]);

  // Handle import jobs errors silently to prevent confusing 404 messages
  useEffect(() => {
    if (importsError && isUnauthorizedError(importsError as Error)) {
      // Don't show toast for import jobs errors - handle silently
      // The metrics error handler above will already redirect if needed
      console.log('Import jobs authentication error - handled silently');
    }
  }, [importsError]);

  // Set default store when stores load - prioritize scope-based selection
  useEffect(() => {
    if (stores.length > 0 && !selectedStore && user) {
      if (scopeType === 'own' && effectiveStoreId) {
        setSelectedStore(effectiveStoreId);
      } else if (scopeType === 'all') {
        setSelectedStore('ALL_STORE');
      } else if (scopeType === 'assigned') {
        setSelectedStore(effectiveStoreId || stores[0]?.kodeGudang || '');
      } else {
        setSelectedStore(stores[0].kodeGudang);
      }
    }
  }, [stores, selectedStore, user, setSelectedStore, scopeType, effectiveStoreId]);

  // Import progress is handled via polling in the useQuery refetchInterval above

  const getImportStatusIcon = (status: string) => {
    switch (status) {
      case 'completed':
        return <CheckCircle className="w-4 h-4 text-green-500" />;
      case 'failed':
        return <XCircle className="w-4 h-4 text-red-500" />;
      case 'queued':
      case 'processing':
        return <Loader2 className="w-4 h-4 text-blue-500 animate-spin" />;
      default:
        return <Clock className="w-4 h-4 text-gray-500" />;
    }
  };

  const getImportStatusColor = (status: string) => {
    switch (status) {
      case 'completed':
        return 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300';
      case 'failed':
        return 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300';
      case 'queued':
      case 'processing':
        return 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300';
      default:
        return 'bg-gray-100 dark:bg-gray-900/30 text-gray-700 dark:text-gray-300';
    }
  };

  const formatDuration = (start: string, end?: string) => {
    const startTime = new Date(start);
    const endTime = end ? new Date(end) : new Date();
    const diffMs = endTime.getTime() - startTime.getTime();
    const diffSecs = Math.floor(diffMs / 1000);
    
    if (diffSecs < 60) return `${diffSecs}s`;
    if (diffSecs < 3600) return `${Math.floor(diffSecs / 60)}m ${diffSecs % 60}s`;
    return `${Math.floor(diffSecs / 3600)}h ${Math.floor((diffSecs % 3600) / 60)}m`;
  };

  const allStores = selectedStore === 'ALL_STORE';
  const transfers = allTransfers.filter(t => allStores || t.dariGudang === selectedStore || t.keGudang === selectedStore);
  const settlements = allSettlements.filter(s => allStores || s.kodeGudang === selectedStore);
  const activeTransfersCount = transfers.filter(t => ['pending', 'shipping'].includes(t.status)).length;
  const inventoryTotalQty = virtualInventory?.reduce((sum, item) => sum + Number(item.qty ?? 0), 0) ?? 0;
  const latestSales = [...recentSales].sort((a, b) =>
    (b.tanggal ?? '').localeCompare(a.tanggal ?? '') || (b.penjualanId ?? 0) - (a.penjualanId ?? 0)
  ).slice(0, 5);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100 dark:from-slate-900 dark:via-slate-800 dark:to-indigo-900 flex items-center justify-center">
        <Skeleton className="w-32 h-8" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100 dark:from-slate-900 dark:via-slate-800 dark:to-indigo-900">
      <Sidebar />
      
      {/* Main Content */}
      <div className={cn("flex-1 transition-all duration-300 ease-in-out", isExpanded ? "ml-64" : "ml-16")}>
        {/* Top Header */}
        <header className="bg-white/10 dark:bg-black/10 backdrop-blur-xl border-b border-white/20 dark:border-gray-800/50 px-6 py-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-3xl font-bold text-gray-900 dark:text-white">Command Center</h2>
              <p className="text-gray-600 dark:text-gray-400 mt-1">
                {new Date().toLocaleDateString('id-ID')}
              </p>
            </div>
            <div className="flex items-center space-x-4">
              {/* Store Display/Selection */}
              {scopeType === 'all' || scopeType === 'assigned' ? (
                // Store Selection - For users with multi-store access
                stores.length > 0 && (
                  <Popover open={storeDropdownOpen} onOpenChange={setStoreDropdownOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      role="combobox"
                      aria-expanded={storeDropdownOpen}
                      className="w-64 justify-between bg-white/20 dark:bg-black/20 backdrop-blur-xl border border-white/20 dark:border-gray-800/50 text-gray-900 dark:text-white"
                      data-testid="select-store"
                    >
                      {selectedStore === 'ALL_STORE'
                        ? "All stores"
                        : selectedStore
                        ? stores.find((store) => store.kodeGudang === selectedStore)?.namaGudang || "Select store..."
                        : "Select store..."}
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-64 p-0 bg-white/90 dark:bg-black/90 backdrop-blur-xl border-white/20 dark:border-gray-800/50">
                    <Command>
                      <CommandInput 
                        placeholder="Search stores..." 
                        className="h-9 border-0 focus:ring-0"
                      />
                      <CommandList>
                        <CommandEmpty>No store found.</CommandEmpty>
                        <CommandGroup>
                          {scopeType === 'all' && !stores.some(store => store.kodeGudang === 'ALL_STORE') && (
                            <CommandItem value="All stores" onSelect={() => {
                              setSelectedStore('ALL_STORE');
                              setStoreDropdownOpen(false);
                            }}>
                              <Check className={cn("mr-2 h-4 w-4", allStores ? "opacity-100" : "opacity-0")} />
                              All stores
                            </CommandItem>
                          )}
                          {stores
                            .filter((store: any) => store.kodeGudang && store.namaGudang && store.kodeGudang.trim() !== '' && store.namaGudang.trim() !== '' && allowedStoreFilter(store.kodeGudang))
                            .map((store) => (
                            <CommandItem
                              key={store.kodeGudang}
                              value={`${store.kodeGudang} ${store.namaGudang}`}
                              onSelect={() => {
                                setSelectedStore(store.kodeGudang);
                                setStoreDropdownOpen(false);
                              }}
                              className="cursor-pointer"
                            >
                              <Check
                                className={cn(
                                  "mr-2 h-4 w-4",
                                  selectedStore === store.kodeGudang ? "opacity-100" : "opacity-0"
                                )}
                              />
                              <div className="flex flex-col">
                                <span className="font-medium">{store.namaGudang}</span>
                                <span className="text-sm text-gray-500 dark:text-gray-400">
                                  {store.kodeGudang}
                                </span>
                              </div>
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
                  )
              ) : (
                // Store Display - For individual store users
                selectedStore && (
                  <div className="text-right">
                    <p className="text-lg font-semibold text-gray-900 dark:text-white">
                      {stores.find(s => s.kodeGudang === selectedStore)?.namaGudang || selectedStore}
                    </p>
                    <p className="text-sm text-gray-600 dark:text-gray-400">
                      {selectedStore}
                    </p>
                  </div>
                )
              )}
            </div>
          </div>
        </header>

        {/* Content */}
        <main className="p-6">
          {selectedStore ? (
            <div className="space-y-6">
              {/* KPI Metric Cards Row */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <Card className="bg-white/70 dark:bg-black/60 backdrop-blur-xl border border-white/30 dark:border-gray-700/50 shadow-lg">
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium text-gray-700 dark:text-gray-300">Today's Sales</p>
                        <div className="text-xl font-bold text-gray-900 dark:text-white">
                          {metricsLoading ? <Skeleton className="h-7 w-24" /> : metricsError ? '—' : `Rp ${Number(metrics?.todaySales || 0).toLocaleString("id-ID")}`}
                        </div>
                      </div>
                      <DollarSign className="w-8 h-8 text-green-600 dark:text-green-400" />
                    </div>
                  </CardContent>
                </Card>
                <Card className="bg-white/70 dark:bg-black/60 backdrop-blur-xl border border-white/30 dark:border-gray-700/50 shadow-lg">
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium text-gray-700 dark:text-gray-300">Today's Transactions</p>
                        <div className="text-xl font-bold text-gray-900 dark:text-white">
                          {metricsLoading ? <Skeleton className="h-7 w-16" /> : metricsError ? '—' : (metrics?.salesCount || 0)}
                        </div>
                      </div>
                      <ShoppingCart className="w-8 h-8 text-blue-600 dark:text-blue-400" />
                    </div>
                  </CardContent>
                </Card>
                <Card className="bg-white/70 dark:bg-black/60 backdrop-blur-xl border border-white/30 dark:border-gray-700/50 shadow-lg">
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium text-gray-700 dark:text-gray-300">Active Transfers</p>
                        <div className="text-xl font-bold text-gray-900 dark:text-white">
                          {transfersLoading ? <Skeleton className="h-7 w-16" /> : transfersError ? '—' : activeTransfersCount}
                        </div>
                      </div>
                      <ArrowRightLeft className="w-8 h-8 text-orange-600 dark:text-orange-400" />
                    </div>
                  </CardContent>
                </Card>
                <Card className="bg-white/70 dark:bg-black/60 backdrop-blur-xl border border-white/30 dark:border-gray-700/50 shadow-lg">
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium text-gray-700 dark:text-gray-300">Units in Stock</p>
                        <div className="text-xl font-bold text-gray-900 dark:text-white">
                          {inventoryLoading ? <Skeleton className="h-7 w-16" /> : inventoryError ? '—' : inventoryTotalQty.toLocaleString('id-ID')}
                        </div>
                      </div>
                      <Package className="w-8 h-8 text-purple-600 dark:text-purple-400" />
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Quick Actions */}
              <Card className="bg-white/70 dark:bg-black/60 backdrop-blur-xl border border-white/30 dark:border-gray-700/50 shadow-lg">
                <CardHeader className="pb-3">
                  <CardTitle className="text-lg flex items-center gap-2 text-gray-900 dark:text-white">
                    <Plus className="w-5 h-5" />
                    Quick Actions
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <Button onClick={() => navigate('/transfers')} variant="outline" className="h-20 flex flex-col items-center gap-2">
                      <ArrowRightLeft className="w-6 h-6" />
                      <span className="text-sm">Transfers</span>
                    </Button>
                    <Button onClick={() => navigate('/settlements')} variant="outline" className="h-20 flex flex-col items-center gap-2">
                      <Calculator className="w-6 h-6" />
                      <span className="text-sm">Settlements</span>
                    </Button>
                    {/* Quick Sale */}
                    <Button 
                      onClick={() => selectedStore === "ALL_STORE" ? navigate("/sales-entry") : setShowSalesModal(true)}
                      variant="outline" 
                      className="h-20 flex flex-col items-center gap-2 bg-white/50 dark:bg-black/50 hover:bg-white/70 dark:hover:bg-black/70 border-white/30 dark:border-gray-600/30 text-gray-900 dark:text-white"
                      title={selectedStore === 'ALL_STORE' ? 
                        "Choose a store in Sales Entry" : 
                        "Create a quick sale transaction"
                      }
                    >
                      <ShoppingCart className="w-6 h-6" />
                      <span className="text-sm">Quick Sale</span>
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* Two-column grid: Recent Sales + Recent Transfers */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Recent Sales */}
                <Card className="bg-white/70 dark:bg-black/60 backdrop-blur-xl border border-white/30 dark:border-gray-700/50 shadow-lg">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-lg flex items-center gap-2 text-gray-900 dark:text-white">
                      <ShoppingCart className="w-5 h-5" />
                      Recent Sales
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {salesLoading ? (
                      <div className="space-y-3">
                        {[...Array(3)].map((_, i) => (
                          <div key={i} className="animate-pulse space-y-2">
                            <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-3/4"></div>
                            <div className="h-3 bg-gray-200 dark:bg-gray-700 rounded w-1/2"></div>
                          </div>
                        ))}
                      </div>
                    ) : recentSales.length > 0 ? (
                      <div className="space-y-3 max-h-80 overflow-y-auto">
                        {latestSales.map((sale, index) => (
                          <div key={index} className="flex items-center justify-between p-3 bg-white/40 dark:bg-black/40 rounded-lg border border-white/20 dark:border-gray-600/30">
                            <div className="flex-1">
                              <p className="font-medium text-gray-900 dark:text-white">{sale.kodeItem}</p>
                              <p className="text-sm text-gray-700 dark:text-gray-300">
                                {sale.tanggal ? new Date(sale.tanggal).toLocaleDateString('id-ID', {timeZone: 'UTC'}) : '—'}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="font-bold text-gray-900 dark:text-white">
                                Rp {Number(sale.finalPrice ?? 0).toLocaleString('id-ID')}
                              </p>
                              <p className="text-sm text-gray-700 dark:text-gray-300">
                                Qty: {sale.quantity ?? sale.qty ?? 1}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-center py-6">
                        <ShoppingCart className="w-12 h-12 text-gray-500 dark:text-gray-400 mx-auto mb-3" />
                        <p className="text-sm text-gray-700 dark:text-gray-300">{salesError ? 'Unable to load sales' : 'No recent sales'}</p>
                      </div>
                    )}
                  </CardContent>
                </Card>

                {/* Recent Transfers */}
                <Card className="bg-white/70 dark:bg-black/60 backdrop-blur-xl border border-white/30 dark:border-gray-700/50 shadow-lg">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-lg flex items-center gap-2 text-gray-900 dark:text-white">
                      <ArrowRightLeft className="w-5 h-5" />
                      Recent Transfers
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {transfersLoading ? (
                      <div className="space-y-3">
                        {[...Array(3)].map((_, i) => (
                          <div key={i} className="animate-pulse space-y-2">
                            <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-3/4"></div>
                            <div className="h-3 bg-gray-200 dark:bg-gray-700 rounded w-1/2"></div>
                          </div>
                        ))}
                      </div>
                    ) : Array.isArray(transfers) && transfers.length > 0 ? (
                      <div className="space-y-3 max-h-80 overflow-y-auto">
                        {transfers.slice(0, 5).map((transfer: any, index: number) => {
                          const statusColor = ['complete','completed'].includes(transfer.status) 
                            ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300'
                            : transfer.status === 'cancelled'
                            ? 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300'
                            : 'bg-yellow-100 dark:bg-yellow-900/30 text-yellow-700 dark:text-yellow-300';
                          return (
                            <div key={transfer.id || index} className="flex items-center justify-between p-3 bg-white/40 dark:bg-black/40 rounded-lg border border-white/20 dark:border-gray-600/30">
                              <div className="flex-1">
                                <p className="font-medium text-gray-900 dark:text-white">{transfer.toNumber || transfer.to_number || `TO-${index + 1}`}</p>
                                <p className="text-sm text-gray-700 dark:text-gray-300">
                                  {transfer.dariGudang || '—'} → {transfer.keGudang || '—'}
                                </p>
                                <p className="text-xs text-gray-500 dark:text-gray-400">
                                  {transfer.tanggal || transfer.date ? format(new Date(transfer.tanggal || transfer.date), 'dd MMM yyyy') : '—'}
                                </p>
                              </div>
                              <Badge className={cn("text-xs border-0", statusColor)}>
                                {transfer.status || 'pending'}
                              </Badge>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="text-center py-6">
                        <ArrowRightLeft className="w-12 h-12 text-gray-500 dark:text-gray-400 mx-auto mb-3" />
                        <p className="text-sm text-gray-700 dark:text-gray-300">{transfersError ? 'Unable to load transfers' : 'No recent transfers'}</p>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* Two-column grid: Recent Settlements + Active Bazars / Import Activity */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Recent Settlements */}
                <Card className="bg-white/70 dark:bg-black/60 backdrop-blur-xl border border-white/30 dark:border-gray-700/50 shadow-lg">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-lg flex items-center gap-2 text-gray-900 dark:text-white">
                      <Calculator className="w-5 h-5" />
                      Recent Settlements
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {settlementsLoading ? (
                      <div className="space-y-3">
                        {[...Array(3)].map((_, i) => (
                          <div key={i} className="animate-pulse space-y-2">
                            <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-3/4"></div>
                            <div className="h-3 bg-gray-200 dark:bg-gray-700 rounded w-1/2"></div>
                          </div>
                        ))}
                      </div>
                    ) : Array.isArray(settlements) && settlements.length > 0 ? (
                      <div className="space-y-3 max-h-80 overflow-y-auto">
                        {settlements.slice(0, 5).map((settlement: any, index: number) => (
                          <div key={settlement.id || index} className="flex items-center justify-between p-3 bg-white/40 dark:bg-black/40 rounded-lg border border-white/20 dark:border-gray-600/30">
                            <div className="flex-1">
                              <p className="font-medium text-gray-900 dark:text-white">
                                {settlement.tanggal || settlement.date ? format(new Date(settlement.tanggal || settlement.date), 'dd MMM yyyy') : '—'}
                              </p>
                              <p className="text-sm text-gray-700 dark:text-gray-300">
                                {settlement.kodeGudang || settlement.store || settlement.bazarName || '—'}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="font-bold text-gray-900 dark:text-white">
                                {settlement.cashAkhir == null ? '—' : `Rp ${Number(settlement.cashAkhir).toLocaleString('id-ID')}`}
                              </p>
                              <Badge variant="secondary" className="text-xs">
                                Closing cash
                              </Badge>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-center py-6">
                        <Calculator className="w-12 h-12 text-gray-500 dark:text-gray-400 mx-auto mb-3" />
                        <p className="text-sm text-gray-700 dark:text-gray-300">{settlementsError ? 'Unable to load settlements' : 'No recent settlements'}</p>
                      </div>
                    )}
                  </CardContent>
                </Card>

                {/* Active Bazars (for all-store users) or Import Activity */}
                {scopeType === 'all' ? (
                  <Card className="bg-white/70 dark:bg-black/60 backdrop-blur-xl border border-white/30 dark:border-gray-700/50 shadow-lg">
                    <CardHeader className="pb-3">
                      <CardTitle className="text-lg flex items-center gap-2 text-gray-900 dark:text-white">
                        <MapPin className="w-5 h-5" />
                        Active Bazars
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      {bazarsLoading ? (
                        <div className="space-y-3">
                          {[...Array(3)].map((_, i) => (
                            <div key={i} className="animate-pulse space-y-2">
                              <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-3/4"></div>
                              <div className="h-3 bg-gray-200 dark:bg-gray-700 rounded w-1/2"></div>
                            </div>
                          ))}
                        </div>
                      ) : Array.isArray(activeBazars) && activeBazars.length > 0 ? (
                        <div className="space-y-3 max-h-80 overflow-y-auto">
                          {activeBazars.map((bazar: any, index: number) => (
                            <div key={bazar.bazarId || index} className="p-3 bg-white/40 dark:bg-black/40 rounded-lg border border-white/20 dark:border-gray-600/30">
                              <p className="font-medium text-gray-900 dark:text-white">{bazar.bazarName || '—'}</p>
                              <p className="text-sm text-gray-700 dark:text-gray-300">
                                <MapPin className="w-3 h-3 inline mr-1" />
                                {bazar.location || '—'}
                              </p>
                              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                <Calendar className="w-3 h-3 inline mr-1" />
                                {bazar.startDate ? format(new Date(bazar.startDate), 'dd MMM') : '—'}
                                {' — '}
                                {bazar.endDate ? format(new Date(bazar.endDate), 'dd MMM yyyy') : '—'}
                              </p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-center py-6">
                          <MapPin className="w-12 h-12 text-gray-500 dark:text-gray-400 mx-auto mb-3" />
                          <p className="text-sm text-gray-700 dark:text-gray-300">No active bazars</p>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                ) : (
                  <Card className="bg-white/70 dark:bg-black/60 backdrop-blur-xl border border-white/30 dark:border-gray-700/50 shadow-lg">
                    <CardHeader className="pb-3">
                      <CardTitle className="text-lg flex items-center gap-2 text-gray-900 dark:text-white">
                        <Upload className="w-5 h-5" />
                        Import Activity
                        {importJobs.filter(job => job.status === 'processing' || job.status === 'queued').length > 0 && (
                          <Badge variant="secondary" className="ml-auto">
                            {importJobs.filter(job => job.status === 'processing' || job.status === 'queued').length} active
                          </Badge>
                        )}
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      {importsLoading ? (
                        <div className="space-y-3">
                          {[...Array(3)].map((_, i) => (
                            <div key={i} className="animate-pulse space-y-2">
                              <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-3/4"></div>
                              <div className="h-2 bg-gray-200 dark:bg-gray-700 rounded"></div>
                            </div>
                          ))}
                        </div>
                      ) : importJobs.length > 0 ? (
                        <div className="space-y-4 max-h-80 overflow-y-auto">
                          {importJobs.slice(0, 5).map((job) => {
                            const progressPercent = job.progress.total > 0 ? (job.progress.current / job.progress.total) * 100 : 0;
                            const isActive = job.status === 'processing' || job.status === 'queued';
                            return (
                              <div key={job.id} className="space-y-2 p-3 bg-white/40 dark:bg-black/40 rounded-lg border border-white/20 dark:border-gray-600/30">
                                <div className="flex items-center justify-between">
                                  <div className="flex items-center gap-2">
                                    {getImportStatusIcon(job.status)}
                                    <div>
                                      <p className="font-medium text-sm text-gray-900 dark:text-white">{job.fileName}</p>
                                      <p className="text-xs text-gray-700 dark:text-gray-300">{job.tableName} • {formatDuration(job.createdAt, job.completedAt)}</p>
                                    </div>
                                  </div>
                                  <Badge className={getImportStatusColor(job.status)}>{job.status}</Badge>
                                </div>
                                {isActive && (
                                  <div className="space-y-1">
                                    <div className="flex justify-between text-xs">
                                      <span className="text-gray-700 dark:text-gray-300">{job.progress.stage}</span>
                                      <span className="text-gray-700 dark:text-gray-300">{job.progress.current.toLocaleString()} / {job.progress.total.toLocaleString()}{job.progress.throughputRps && ` (${Math.round(job.progress.throughputRps)}/s)`}</span>
                                    </div>
                                    <Progress value={progressPercent} className="h-2" />
                                  </div>
                                )}
                                {job.status === 'completed' && job.result && (
                                  <div className="flex justify-between text-xs text-gray-700 dark:text-gray-300">
                                    <span>✅ {job.result.newRecords} new</span>
                                    <span>🔄 {job.result.updatedRecords} updated</span>
                                    {job.result.errorRecords > 0 && <span className="text-red-700 dark:text-red-300">❌ {job.result.errorRecords} errors</span>}
                                  </div>
                                )}
                                {job.status === 'failed' && job.error && <p className="text-xs text-red-700 dark:text-red-300 truncate">Error: {job.error}</p>}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="text-center py-6">
                          <FileText className="w-12 h-12 text-gray-500 dark:text-gray-400 mx-auto mb-3" />
                          <p className="text-sm text-gray-700 dark:text-gray-300">No recent imports</p>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                )}
              </div>

              {/* Import Activity (for all-store users, show here since Active Bazars took its slot above) */}
              {scopeType === 'all' && (
                <Card className="bg-white/70 dark:bg-black/60 backdrop-blur-xl border border-white/30 dark:border-gray-700/50 shadow-lg">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-lg flex items-center gap-2 text-gray-900 dark:text-white">
                      <Upload className="w-5 h-5" />
                      Import Activity
                      {importJobs.filter(job => job.status === 'processing' || job.status === 'queued').length > 0 && (
                        <Badge variant="secondary" className="ml-auto">
                          {importJobs.filter(job => job.status === 'processing' || job.status === 'queued').length} active
                        </Badge>
                      )}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {importsLoading ? (
                      <div className="space-y-3">
                        {[...Array(3)].map((_, i) => (
                          <div key={i} className="animate-pulse space-y-2">
                            <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-3/4"></div>
                            <div className="h-2 bg-gray-200 dark:bg-gray-700 rounded"></div>
                          </div>
                        ))}
                      </div>
                    ) : importsError ? (
                      <div className="text-center py-6">
                        <FileText className="w-12 h-12 text-gray-500 dark:text-gray-400 mx-auto mb-3" />
                        <p className="text-sm text-gray-700 dark:text-gray-300">Import activity unavailable</p>
                      </div>
                    ) : importJobs.length > 0 ? (
                      <div className="space-y-4 max-h-80 overflow-y-auto">
                        {importJobs.slice(0, 5).map((job) => {
                          const progressPercent = job.progress.total > 0 ? (job.progress.current / job.progress.total) * 100 : 0;
                          const isActive = job.status === 'processing' || job.status === 'queued';
                          
                          return (
                            <div key={job.id} className="space-y-2 p-3 bg-white/40 dark:bg-black/40 rounded-lg border border-white/20 dark:border-gray-600/30">
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                  {getImportStatusIcon(job.status)}
                                  <div>
                                    <p className="font-medium text-sm text-gray-900 dark:text-white">
                                      {job.fileName}
                                    </p>
                                    <p className="text-xs text-gray-700 dark:text-gray-300">
                                      {job.tableName} • {formatDuration(job.createdAt, job.completedAt)}
                                    </p>
                                  </div>
                                </div>
                                <Badge className={getImportStatusColor(job.status)}>
                                  {job.status}
                                </Badge>
                              </div>
                              
                              {isActive && (
                                <div className="space-y-1">
                                  <div className="flex justify-between text-xs">
                                    <span className="text-gray-700 dark:text-gray-300">{job.progress.stage}</span>
                                    <span className="text-gray-700 dark:text-gray-300">
                                      {job.progress.current.toLocaleString()} / {job.progress.total.toLocaleString()}
                                      {job.progress.throughputRps && ` (${Math.round(job.progress.throughputRps)}/s)`}
                                    </span>
                                  </div>
                                  <Progress value={progressPercent} className="h-2" />
                                </div>
                              )}
                              
                              {job.status === 'completed' && job.result && (
                                <div className="flex justify-between text-xs text-gray-700 dark:text-gray-300">
                                  <span>✅ {job.result.newRecords} new</span>
                                  <span>🔄 {job.result.updatedRecords} updated</span>
                                  {job.result.errorRecords > 0 && (
                                    <span className="text-red-700 dark:text-red-300">❌ {job.result.errorRecords} errors</span>
                                  )}
                                </div>
                              )}
                              
                              {job.status === 'failed' && job.error && (
                                <p className="text-xs text-red-700 dark:text-red-300 truncate">
                                  Error: {job.error}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="text-center py-6">
                        <FileText className="w-12 h-12 text-gray-500 dark:text-gray-400 mx-auto mb-3" />
                        <p className="text-sm text-gray-700 dark:text-gray-300">No recent imports</p>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}

            </div>
          ) : (
            /* Empty State */
            <div className="text-center py-12">
              <div className="w-16 h-16 bg-gray-200 dark:bg-gray-700 rounded-full flex items-center justify-center mx-auto mb-4">
                <Package className="w-8 h-8 text-gray-500" />
              </div>
              <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-2">Select a Store</h3>
              <p className="text-gray-600 dark:text-gray-400">Choose a store from the dropdown to view your command center.</p>
            </div>
          )}
        </main>
      </div>

      {/* Sales Entry Modal */}
      <SalesEntryModal 
        selectedStore={selectedStore}
        isOpen={showSalesModal} 
        onClose={() => setShowSalesModal(false)} 
      />
    </div>
  );
}
