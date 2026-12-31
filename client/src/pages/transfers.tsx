import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useGlobalStore } from "@/hooks/useGlobalStore";
import { isUnauthorizedError } from "@/lib/authUtils";

import { Sidebar } from "@/components/sidebar";
import { TransferImportModal } from "@/components/TransferImportModal";
import { BarcodeScanner } from "@/components/barcode-scanner";
import { SignaturePad } from "@/components/signature-pad";
import { useStoreAuth } from "@/hooks/useStoreAuth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Check, ChevronsUpDown, Trash2, Edit, Plus, Save, X, FileDown, ScanLine, ArrowRightLeft, Undo2, Truck, PenTool, CheckCircle, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const TRANSFER_TYPES = [
  { value: 'transfer_order', label: 'Transfer Order', description: 'Gudang Produksi → Store', icon: Truck },
  { value: 'transfer', label: 'Transfer', description: 'Store → Store', icon: ArrowRightLeft },
  { value: 'return', label: 'Return', description: 'Store → Gudang Produksi', icon: Undo2 },
] as const;

const RETURN_REASONS = [
  { value: 'defect', label: 'Cacat / Defect' },
  { value: 'expired', label: 'Expired / Kadaluarsa' },
  { value: 'damaged', label: 'Rusak / Damaged' },
  { value: 'wrong_item', label: 'Salah Kirim / Wrong Item' },
  { value: 'overstock', label: 'Kelebihan Stok / Overstock' },
  { value: 'other', label: 'Lainnya / Other' },
];

const transferFormSchema = z.object({
  transferType: z.string().min(1, "Transfer type is required"),
  dariGudang: z.string().min(1, "Source store is required"),
  keGudang: z.string().min(1, "Destination store is required"),
  tanggal: z.string().min(1, "Date is required"),
  returnReason: z.string().optional(),
  notes: z.string().optional(),
  file: z.instanceof(File).optional(),
});

type TransferFormData = z.infer<typeof transferFormSchema>;

export default function Transfers() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { effectiveStoreId, scopeType, isStoreLocked, allowedStoreFilter } = useGlobalStore();
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [selectedTransferId, setSelectedTransferId] = useState<number | null>(null);
  const [toStoreOpen, setToStoreOpen] = useState(false);
  const [fromStoreOpen, setFromStoreOpen] = useState(false);
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [selectedTransferForDetails, setSelectedTransferForDetails] = useState<any>(null);
  const [transferFile, setTransferFile] = useState<File | null>(null);
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [showScanner, setShowScanner] = useState(false);
  const [scannedItems, setScannedItems] = useState<Array<{sn: string, kodeItem?: string, namaItem?: string, qty: number}>>([]);
  const { user } = useStoreAuth();

  const form = useForm<TransferFormData>({
    resolver: zodResolver(transferFormSchema),
    defaultValues: {
      transferType: "transfer_order",
      dariGudang: "",
      keGudang: "",
      tanggal: new Date().toISOString().split('T')[0],
      returnReason: "",
      notes: "",
      file: undefined as any,
    },
  });

  const selectedTransferType = form.watch("transferType");

  useEffect(() => {
    if (effectiveStoreId && !form.getValues('dariGudang')) {
      form.setValue('dariGudang', effectiveStoreId);
    }
  }, [effectiveStoreId]);

  const { data: stores } = useQuery<any[]>({
    queryKey: ["/api/stores"],
    retry: false,
  });

  const filteredStores = (stores || []).filter((s: any) => allowedStoreFilter(s.kodeGudang));

  const { data: transfers, isLoading: transfersLoading } = useQuery<any[]>({
    queryKey: ["/api/transfers"],
    retry: false,
  });

  const displayedTransfers = (transfers || []).filter((t: any) => {
    if (typeFilter === "all") return true;
    return t.transferType === typeFilter;
  });

  const createTransferWithFileMutation = useMutation({
    mutationFn: async (data: TransferFormData & { file: File }) => {
      const formData = new FormData();
      formData.append('dariGudang', data.dariGudang);
      formData.append('keGudang', data.keGudang);
      formData.append('tanggal', data.tanggal);
      formData.append('transferType', data.transferType);
      if (data.returnReason) formData.append('returnReason', data.returnReason);
      if (data.notes) formData.append('notes', data.notes);
      formData.append('file', data.file);
      
      const token = localStorage.getItem('accessToken');
      const headers: HeadersInit = {};
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      
      let response = await fetch('/api/transfers/create-with-import', {
        method: 'POST',
        body: formData,
        credentials: 'include',
        headers,
      });
      
      if (response.status === 401) {
        const refreshToken = localStorage.getItem('refreshToken');
        if (refreshToken) {
          const refreshRes = await fetch('/api/auth/refresh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token: refreshToken }),
            credentials: 'include',
          });
          if (refreshRes.ok) {
            const refreshData = await refreshRes.json();
            if (refreshData.access_token) {
              localStorage.setItem('accessToken', refreshData.access_token);
              headers['Authorization'] = `Bearer ${refreshData.access_token}`;
              const retryFormData = new FormData();
              retryFormData.append('dariGudang', data.dariGudang);
              retryFormData.append('keGudang', data.keGudang);
              retryFormData.append('tanggal', data.tanggal);
              retryFormData.append('transferType', data.transferType);
              if (data.returnReason) retryFormData.append('returnReason', data.returnReason);
              if (data.notes) retryFormData.append('notes', data.notes);
              retryFormData.append('file', data.file);
              response = await fetch('/api/transfers/create-with-import', {
                method: 'POST',
                body: retryFormData,
                credentials: 'include',
                headers,
              });
            }
          }
        }
      }
      
      if (!response.ok) {
        const error = await response.text();
        throw new Error(error || 'Failed to create transfer');
      }
      
      return response.json();
    },
    onSuccess: (result) => {
      toast({
        title: "Success",
        description: `Transfer order created with ${result.import?.inserted || 0} items imported`,
      });
      queryClient.invalidateQueries({ queryKey: ["/api/transfers"] });
      if (result.toNumber) {
        queryClient.invalidateQueries({ queryKey: ['/api/transfers', result.toNumber, 'items'] });
      }
      form.reset();
      setTransferFile(null);
      setScannedItems([]);
      setShowTransferModal(false);
    },
    onError: (error) => {
      if (isUnauthorizedError(error as Error)) {
        toast({ title: "Unauthorized", description: "You are logged out. Logging in again...", variant: "destructive" });
        setTimeout(() => { window.location.replace("/api/login"); }, 500);
        return;
      }
      toast({ title: "Error", description: error instanceof Error ? error.message : "Failed to create transfer order", variant: "destructive" });
    },
  });

  const createTransferWithItemsMutation = useMutation({
    mutationFn: async (data: TransferFormData) => {
      const now = new Date();
      const yearMonth = `${now.getFullYear().toString().slice(-2)}${(now.getMonth() + 1).toString().padStart(2, '0')}`;
      const toNumber = `${yearMonth}-${Date.now().toString().slice(-4)}`;
      
      const transfer = await apiRequest('POST', '/api/transfers', {
        toNumber,
        transferType: data.transferType,
        dariGudang: data.dariGudang,
        keGudang: data.keGudang,
        tanggal: data.tanggal,
        returnReason: data.returnReason || null,
        notes: data.notes || null,
      });
      const result = await transfer.json();
      
      for (const item of scannedItems) {
        await apiRequest('POST', `/api/transfers/${result.toNumber}/items`, {
          sn: item.sn,
          kodeItem: item.kodeItem || '',
          namaItem: item.namaItem || '',
          qty: item.qty,
        });
      }
      
      return result;
    },
    onSuccess: (result) => {
      toast({
        title: "Success",
        description: `Transfer created with ${scannedItems.length} items`,
      });
      queryClient.invalidateQueries({ queryKey: ["/api/transfers"] });
      queryClient.invalidateQueries({ queryKey: ['/api/transfers', result.toNumber, 'items'] });
      form.reset();
      setScannedItems([]);
      setShowScanner(false);
      setShowTransferModal(false);
    },
    onError: (error) => {
      if (isUnauthorizedError(error as Error)) {
        toast({ title: "Unauthorized", description: "You are logged out.", variant: "destructive" });
        setTimeout(() => { window.location.replace("/api/login"); }, 500);
        return;
      }
      toast({ title: "Error", description: error instanceof Error ? error.message : "Failed to create transfer", variant: "destructive" });
    },
  });

  const onSubmit = (data: TransferFormData) => {
    if (data.dariGudang === data.keGudang) {
      toast({ title: "Validation Error", description: "Source and destination stores must be different", variant: "destructive" });
      return;
    }
    if (!transferFile && scannedItems.length === 0) {
      toast({ title: "Validation Error", description: "Please upload a file or scan items", variant: "destructive" });
      return;
    }
    if (transferFile) {
      createTransferWithFileMutation.mutate({ ...data, file: transferFile });
    } else if (scannedItems.length > 0) {
      createTransferWithItemsMutation.mutate(data);
    }
  };


  const handleBarcodeScan = async (decodedText: string) => {
    if (scannedItems.some(item => item.sn === decodedText)) {
      toast({ title: "Duplicate", description: `Item ${decodedText} already scanned`, variant: "destructive" });
      return;
    }
    
    const sourceStore = form.getValues('dariGudang');
    
    try {
      const response = await fetch(`/api/transfers/lookup-barcode?sn=${encodeURIComponent(decodedText)}${sourceStore ? `&store=${encodeURIComponent(sourceStore)}` : ''}`, {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('accessToken') || ''}`,
        },
        credentials: 'include',
      });
      
      if (response.ok) {
        const match = await response.json();
        setScannedItems(prev => [...prev, {
          sn: decodedText,
          kodeItem: match.kodeItem || '',
          namaItem: match.namaItem || '',
          qty: 1,
        }]);
        toast({ title: "Scanned", description: `${match.namaItem || decodedText} added` });
      } else {
        setScannedItems(prev => [...prev, { sn: decodedText, kodeItem: '', namaItem: '', qty: 1 }]);
        toast({ title: "Scanned", description: `Item ${decodedText} added (not found in records)`, variant: "destructive" });
      }
    } catch {
      setScannedItems(prev => [...prev, { sn: decodedText, kodeItem: '', namaItem: '', qty: 1 }]);
      toast({ title: "Scanned", description: `Item ${decodedText} added (lookup failed)` });
    }
  };

  const removeScannedItem = (sn: string) => {
    setScannedItems(prev => prev.filter(i => i.sn !== sn));
  };

  const getTransferStatus = (transfer: any) => {
    const status = transfer.status || 'pending';
    switch (status) {
      case 'shipping':
        return { status: 'Shipping', color: 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300' };
      case 'complete':
        return { status: 'Complete', color: 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300' };
      case 'pending':
      default:
        return { status: 'Pending', color: 'bg-orange-100 dark:bg-orange-900/30 text-orange-700 dark:text-orange-300' };
    }
  };

  const getTransferTypeBadge = (type: string) => {
    switch (type) {
      case 'transfer_order':
        return { label: 'Transfer Order', color: 'bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300' };
      case 'transfer':
        return { label: 'Transfer', color: 'bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300' };
      case 'return':
        return { label: 'Return', color: 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300' };
      default:
        return { label: type, color: 'bg-gray-100 dark:bg-gray-900/30 text-gray-700 dark:text-gray-300' };
    }
  };

  const getTypeIcon = (type: string) => {
    switch (type) {
      case 'transfer_order': return <Truck className="w-5 h-5 text-white" />;
      case 'transfer': return <ArrowRightLeft className="w-5 h-5 text-white" />;
      case 'return': return <Undo2 className="w-5 h-5 text-white" />;
      default: return <ArrowRightLeft className="w-5 h-5 text-white" />;
    }
  };

  const getTypeGradient = (type: string) => {
    switch (type) {
      case 'transfer_order': return 'from-purple-500 to-purple-600';
      case 'transfer': return 'from-indigo-500 to-indigo-600';
      case 'return': return 'from-red-500 to-red-600';
      default: return 'from-purple-500 to-pink-600';
    }
  };

  const updateStatusMutation = useMutation({
    mutationFn: async ({ toNumber, status }: { toNumber: string; status: string }) => {
      const res = await apiRequest('PUT', `/api/transfers/${toNumber}`, { status });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || 'Failed to update status');
      }
      return res;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/transfers'] });
      toast({ title: "Success", description: "Transfer status updated successfully" });
    },
    onError: (error) => {
      toast({ title: "Error", description: error instanceof Error ? error.message : "Failed to update status", variant: "destructive" });
    },
  });

  const deleteTransferMutation = useMutation({
    mutationFn: async (toNumber: string) => {
      return await apiRequest('DELETE', `/api/transfers/${toNumber}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/transfers'] });
      toast({ title: "Success", description: "Transfer order deleted successfully" });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message || "Failed to delete", variant: "destructive" });
    },
  });

  const downloadPdf = async (toNumber: string) => {
    try {
      const token = localStorage.getItem('accessToken');
      const response = await fetch(`/api/generate-pdf/transfer/${toNumber}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token || ''}`,
          'Content-Type': 'application/json',
        },
        credentials: 'include',
      });
      
      if (!response.ok) throw new Error('Failed to generate PDF');
      
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Transfer_${toNumber}.pdf`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      toast({ title: "Success", description: "PDF downloaded" });
    } catch {
      toast({ title: "Error", description: "Failed to generate PDF", variant: "destructive" });
    }
  };

  const transferCounts = {
    all: (transfers || []).length,
    transfer_order: (transfers || []).filter((t: any) => t.transferType === 'transfer_order').length,
    transfer: (transfers || []).filter((t: any) => t.transferType === 'transfer').length,
    return: (transfers || []).filter((t: any) => t.transferType === 'return').length,
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100 dark:from-slate-900 dark:via-slate-800 dark:to-indigo-900">
      <Sidebar />
      
      <div className="ml-64 flex-1">
        <header className="bg-white/10 dark:bg-black/10 backdrop-blur-xl border-b border-white/20 dark:border-gray-800/50 px-6 py-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-3xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                Transfer Orders
                {scopeType !== 'all' && (
                  <Badge variant="outline" className="text-xs font-normal">{scopeType === 'own' ? 'Own Store' : 'Assigned Stores'}</Badge>
                )}
              </h2>
              <p className="text-gray-600 dark:text-gray-400 mt-1">Manage stock transfers, inter-store movements, and returns</p>
            </div>
            <Button
              onClick={() => {
                form.reset({
                  transferType: "transfer_order",
                  dariGudang: effectiveStoreId || "",
                  keGudang: "",
                  tanggal: new Date().toISOString().split('T')[0],
                  returnReason: "",
                  notes: "",
                });
                setTransferFile(null);
                setScannedItems([]);
                setShowScanner(false);
                setShowTransferModal(true);
              }}
              className="bg-gradient-to-r from-purple-500 to-purple-600 hover:from-purple-600 hover:to-purple-700"
              data-testid="button-new-transfer"
            >
              <Plus className="w-4 h-4 mr-2" />
              New Transfer
            </Button>
          </div>
        </header>

        <main className="p-6">
          <div className="flex gap-2 mb-4 flex-wrap">
            <Button
              variant={typeFilter === "all" ? "default" : "outline"}
              size="sm"
              onClick={() => setTypeFilter("all")}
            >
              All ({transferCounts.all})
            </Button>
            <Button
              variant={typeFilter === "transfer_order" ? "default" : "outline"}
              size="sm"
              onClick={() => setTypeFilter("transfer_order")}
              className={typeFilter === "transfer_order" ? "bg-purple-600 hover:bg-purple-700" : ""}
            >
              <Truck className="w-3 h-3 mr-1" />
              Transfer Orders ({transferCounts.transfer_order})
            </Button>
            <Button
              variant={typeFilter === "transfer" ? "default" : "outline"}
              size="sm"
              onClick={() => setTypeFilter("transfer")}
              className={typeFilter === "transfer" ? "bg-indigo-600 hover:bg-indigo-700" : ""}
            >
              <ArrowRightLeft className="w-3 h-3 mr-1" />
              Transfers ({transferCounts.transfer})
            </Button>
            <Button
              variant={typeFilter === "return" ? "default" : "outline"}
              size="sm"
              onClick={() => setTypeFilter("return")}
              className={typeFilter === "return" ? "bg-red-600 hover:bg-red-700" : ""}
            >
              <Undo2 className="w-3 h-3 mr-1" />
              Returns ({transferCounts.return})
            </Button>
          </div>

          <Card className="bg-white/20 dark:bg-black/20 backdrop-blur-xl border border-white/20 dark:border-gray-800/50">
            <CardHeader>
              <CardTitle className="text-gray-900 dark:text-white">
                {typeFilter === "all" ? "All Transfers" : TRANSFER_TYPES.find(t => t.value === typeFilter)?.label || "Transfers"}
                <span className="ml-2 text-sm text-gray-500">({displayedTransfers.length} orders)</span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {transfersLoading ? (
                <div className="space-y-4">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <div key={i} className="animate-pulse">
                      <div className="flex items-center justify-between p-4 bg-white/10 dark:bg-black/10 rounded-xl">
                        <div className="flex items-center space-x-4">
                          <Skeleton className="w-12 h-12 rounded-lg" />
                          <div className="space-y-2">
                            <Skeleton className="w-32 h-4" />
                            <Skeleton className="w-24 h-3" />
                          </div>
                        </div>
                        <Skeleton className="w-20 h-6 rounded-full" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : displayedTransfers.length > 0 ? (
                <div className="space-y-4">
                  {displayedTransfers.map((transfer: any) => {
                    const status = getTransferStatus(transfer);
                    const typeBadge = getTransferTypeBadge(transfer.transferType || 'transfer_order');
                    const fromStore = stores?.find((s: any) => s.kodeGudang === transfer.dariGudang);
                    const toStore = stores?.find((s: any) => s.kodeGudang === transfer.keGudang);

                    return (
                      <div
                        key={transfer.toNumber}
                        className="flex items-center justify-between p-4 bg-white/10 dark:bg-black/10 rounded-xl hover:bg-white/20 dark:hover:bg-black/20 transition-colors"
                        data-testid={`card-transfer-${transfer.toNumber}`}
                      >
                        <div className="flex items-center space-x-4">
                          <div className={`w-12 h-12 bg-gradient-to-r ${getTypeGradient(transfer.transferType || 'transfer_order')} rounded-lg flex items-center justify-center`}>
                            {getTypeIcon(transfer.transferType || 'transfer_order')}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <p className="font-medium text-gray-900 dark:text-white">
                                {transfer.toNumber}
                              </p>
                              <Badge className={`text-xs ${typeBadge.color} border-0`}>
                                {typeBadge.label}
                              </Badge>
                            </div>
                            <p className="text-sm text-gray-500 dark:text-gray-400">
                              {fromStore?.namaGudang || transfer.dariGudang} → {toStore?.namaGudang || transfer.keGudang}
                            </p>
                            <div className="flex items-center gap-2">
                              <p className="text-xs text-gray-400 mt-1">
                                {transfer.tanggal}
                              </p>
                              {transfer.transferType === 'return' && transfer.returnReason && (
                                <Badge variant="outline" className="text-xs mt-1">
                                  {RETURN_REASONS.find(r => r.value === transfer.returnReason)?.label || transfer.returnReason}
                                </Badge>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center space-x-3">
                          <Select
                            value={transfer.status || 'pending'}
                            onValueChange={(newStatus) => {
                              updateStatusMutation.mutate({ toNumber: transfer.toNumber, status: newStatus });
                            }}
                          >
                            <SelectTrigger className={`w-[120px] ${status.color} border-0`}>
                              <SelectValue placeholder="Status" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="pending">
                                <span className="flex items-center">
                                  <span className="w-2 h-2 rounded-full bg-orange-500 mr-2"></span>
                                  Pending
                                </span>
                              </SelectItem>
                              <SelectItem value="shipping">
                                <span className="flex items-center">
                                  <span className="w-2 h-2 rounded-full bg-blue-500 mr-2"></span>
                                  Shipping
                                </span>
                              </SelectItem>
                              <SelectItem value="complete">
                                <span className="flex items-center">
                                  <span className="w-2 h-2 rounded-full bg-green-500 mr-2"></span>
                                  Complete
                                </span>
                              </SelectItem>
                            </SelectContent>
                          </Select>
                          <div className="flex space-x-1">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => downloadPdf(transfer.toNumber)}
                              className="border-amber-600 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-900/20"
                              title="Download PDF"
                            >
                              <FileDown className="h-4 w-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setSelectedTransferId(transfer.toNumber);
                                setShowImportModal(true);
                              }}
                              className="border-emerald-600 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/20"
                              data-testid={`button-import-items-${transfer.toNumber}`}
                              title="Import Items"
                            >
                              <i className="fas fa-upload"></i>
                            </Button>
                            {(user?.role === 'SPG' || user?.role === 'Supervisor' || user?.role === 'Store Supervisor' || user?.role === 'System Administrator') && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setSelectedTransferForDetails(transfer);
                                  setShowDetailsModal(true);
                                }}
                                className="border-green-600 text-green-600 hover:bg-green-50 dark:hover:bg-green-900/20"
                                title="Sign Transfer"
                              >
                                <PenTool className="h-4 w-4" />
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setSelectedTransferForDetails(transfer);
                                setShowDetailsModal(true);
                              }}
                              className="text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
                              data-testid={`button-view-transfer-${transfer.toNumber}`}
                            >
                              View
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                if (confirm(`Delete transfer ${transfer.toNumber}? This will also delete all items.`)) {
                                  deleteTransferMutation.mutate(transfer.toNumber);
                                }
                              }}
                              className="text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-900/20"
                              data-testid={`button-delete-transfer-${transfer.toNumber}`}
                              disabled={deleteTransferMutation.isPending}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center py-12">
                  <div className="w-16 h-16 bg-gradient-to-r from-purple-500 to-pink-600 rounded-full flex items-center justify-center mx-auto mb-4">
                    <ArrowRightLeft className="w-8 h-8 text-white" />
                  </div>
                  <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-2">No transfers found</h3>
                  <p className="text-gray-500 dark:text-gray-400 mb-6">
                    {typeFilter !== "all" ? `No ${TRANSFER_TYPES.find(t => t.value === typeFilter)?.label} orders found.` : "No transfer orders have been created yet."}
                  </p>
                  <Button
                    onClick={() => setShowTransferModal(true)}
                    className="bg-gradient-to-r from-purple-500 to-purple-600 hover:from-purple-600 hover:to-purple-700"
                  >
                    Create First Transfer
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </main>
      </div>

      {/* New Transfer Modal */}
      <Dialog open={showTransferModal} onOpenChange={setShowTransferModal}>
        <DialogContent className="max-w-lg bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-2xl font-bold text-gray-900 dark:text-white">
              New Transfer
            </DialogTitle>
          </DialogHeader>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
              {/* Transfer Type Selection */}
              <FormField
                control={form.control}
                name="transferType"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-gray-700 dark:text-gray-300">Transfer Type</FormLabel>
                    <div className="grid grid-cols-3 gap-2">
                      {TRANSFER_TYPES.map((type) => {
                        const Icon = type.icon;
                        const isSelected = field.value === type.value;
                        return (
                          <button
                            key={type.value}
                            type="button"
                            onClick={() => field.onChange(type.value)}
                            className={cn(
                              "flex flex-col items-center p-3 rounded-lg border-2 transition-all",
                              isSelected
                                ? "border-purple-500 bg-purple-50 dark:bg-purple-900/20"
                                : "border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600"
                            )}
                          >
                            <Icon className={cn("w-5 h-5 mb-1", isSelected ? "text-purple-600" : "text-gray-500")} />
                            <span className={cn("text-xs font-medium", isSelected ? "text-purple-700 dark:text-purple-300" : "text-gray-600 dark:text-gray-400")}>
                              {type.label}
                            </span>
                            <span className="text-[10px] text-gray-400 dark:text-gray-500 mt-0.5">{type.description}</span>
                          </button>
                        );
                      })}
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* Source Store */}
              <FormField
                control={form.control}
                name="dariGudang"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-gray-700 dark:text-gray-300">
                      {selectedTransferType === 'return' ? 'From Store (Returning)' : 'From Store / Source'}
                    </FormLabel>
                    <Popover open={fromStoreOpen} onOpenChange={setFromStoreOpen}>
                      <PopoverTrigger asChild>
                        <FormControl>
                          <Button
                            variant="outline"
                            role="combobox"
                            aria-expanded={fromStoreOpen}
                            className="w-full justify-between text-left font-normal bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700"
                          >
                            {field.value
                              ? stores?.find((store: any) => store.kodeGudang === field.value)?.namaGudang
                              : "Select source store"}
                            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                          </Button>
                        </FormControl>
                      </PopoverTrigger>
                      <PopoverContent className="w-full p-0" align="start">
                        <Command>
                          <CommandInput placeholder="Search stores..." className="h-9 border-0 focus:ring-0" />
                          <CommandList>
                            <CommandEmpty>No store found.</CommandEmpty>
                            <CommandGroup>
                              {(stores || []).map((store: any) => (
                                <CommandItem
                                  key={store.kodeGudang}
                                  value={`${store.kodeGudang} ${store.namaGudang}`}
                                  onSelect={() => { field.onChange(store.kodeGudang); setFromStoreOpen(false); }}
                                  className="cursor-pointer"
                                >
                                  <Check className={cn("mr-2 h-4 w-4", field.value === store.kodeGudang ? "opacity-100" : "opacity-0")} />
                                  <div className="flex flex-col">
                                    <span className="font-medium">{store.namaGudang}</span>
                                    <span className="text-sm text-gray-500">{store.kodeGudang}</span>
                                  </div>
                                </CommandItem>
                              ))}
                            </CommandGroup>
                          </CommandList>
                        </Command>
                      </PopoverContent>
                    </Popover>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* Destination Store */}
              <FormField
                control={form.control}
                name="keGudang"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-gray-700 dark:text-gray-300">
                      {selectedTransferType === 'return' ? 'To Gudang Produksi / Storage' : 'To Store / Destination'}
                    </FormLabel>
                    <Popover open={toStoreOpen} onOpenChange={setToStoreOpen}>
                      <PopoverTrigger asChild>
                        <FormControl>
                          <Button
                            variant="outline"
                            role="combobox"
                            aria-expanded={toStoreOpen}
                            className="w-full justify-between text-left font-normal bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700"
                          >
                            {field.value
                              ? stores?.find((store: any) => store.kodeGudang === field.value)?.namaGudang
                              : "Select destination store"}
                            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                          </Button>
                        </FormControl>
                      </PopoverTrigger>
                      <PopoverContent className="w-full p-0" align="start">
                        <Command>
                          <CommandInput placeholder="Search stores..." className="h-9 border-0 focus:ring-0" />
                          <CommandList>
                            <CommandEmpty>No store found.</CommandEmpty>
                            <CommandGroup>
                              {(stores || []).map((store: any) => (
                                <CommandItem
                                  key={store.kodeGudang}
                                  value={`${store.kodeGudang} ${store.namaGudang}`}
                                  onSelect={() => { field.onChange(store.kodeGudang); setToStoreOpen(false); }}
                                  className="cursor-pointer"
                                >
                                  <Check className={cn("mr-2 h-4 w-4", field.value === store.kodeGudang ? "opacity-100" : "opacity-0")} />
                                  <div className="flex flex-col">
                                    <span className="font-medium">{store.namaGudang}</span>
                                    <span className="text-sm text-gray-500">{store.kodeGudang}</span>
                                  </div>
                                </CommandItem>
                              ))}
                            </CommandGroup>
                          </CommandList>
                        </Command>
                      </PopoverContent>
                    </Popover>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* Return Reason - only show for returns */}
              {selectedTransferType === 'return' && (
                <FormField
                  control={form.control}
                  name="returnReason"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-gray-700 dark:text-gray-300">Return Reason</FormLabel>
                      <Select onValueChange={field.onChange} defaultValue={field.value}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Select reason for return" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {RETURN_REASONS.map((reason) => (
                            <SelectItem key={reason.value} value={reason.value}>
                              {reason.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              {/* Date */}
              <FormField
                control={form.control}
                name="tanggal"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-gray-700 dark:text-gray-300">Date</FormLabel>
                    <FormControl>
                      <Input type="date" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* Notes */}
              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-gray-700 dark:text-gray-300">Notes (optional)</FormLabel>
                    <FormControl>
                      <Textarea placeholder="Additional notes..." {...field} rows={2} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* Items Input: File Upload only for transfer_order, Tabs for transfer/return */}
              <div className="border-t border-gray-200 dark:border-gray-700 pt-4">
                {selectedTransferType === 'transfer_order' ? (
                  <div className="space-y-3">
                    <FormField
                      control={form.control}
                      name="file"
                      render={({ field: { value, onChange, ...field } }) => (
                        <FormItem>
                          <FormLabel className="text-gray-700 dark:text-gray-300">
                            Import File (.csv, .xlsx, .xls)
                          </FormLabel>
                          <FormControl>
                            <Input
                              type="file"
                              accept=".csv,.xlsx,.xls"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) {
                                  onChange(file);
                                  setTransferFile(file);
                                }
                              }}
                              className="cursor-pointer"
                              {...field}
                            />
                          </FormControl>
                          {transferFile && (
                            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                              Selected: {transferFile.name} ({(transferFile.size / 1024).toFixed(1)} KB)
                            </p>
                          )}
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <p className="text-xs text-gray-500">
                      Required columns: sn, kode_item, nama_item (optional), qty. Item details will be looked up from the reference sheet.
                    </p>
                  </div>
                ) : (
                  <Tabs defaultValue="scan" className="w-full">
                    <TabsList className="grid w-full grid-cols-2">
                      <TabsTrigger value="scan">Scan Barcode</TabsTrigger>
                      <TabsTrigger value="file">Upload File</TabsTrigger>
                    </TabsList>

                    <TabsContent value="scan" className="space-y-3">
                      <p className="text-xs text-gray-500">
                        Scan serial numbers from items previously transferred to this store. Item details will be auto-filled.
                      </p>
                      {!showScanner ? (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setShowScanner(true)}
                          className="w-full"
                        >
                          <ScanLine className="w-4 h-4 mr-2" />
                          Open Camera Scanner
                        </Button>
                      ) : (
                        <BarcodeScanner
                          onScan={handleBarcodeScan}
                          onError={(err) => toast({ title: "Scanner Error", description: err, variant: "destructive" })}
                          continuous={true}
                        />
                      )}

                      {scannedItems.length > 0 && (
                        <div className="space-y-2">
                          <Label className="text-sm font-medium">Scanned Items ({scannedItems.length})</Label>
                          <div className="max-h-40 overflow-y-auto space-y-1">
                            {scannedItems.map((item, idx) => (
                              <div key={idx} className="flex items-center justify-between p-2 bg-gray-50 dark:bg-gray-800 rounded text-sm">
                                <div>
                                  <span className="font-mono font-medium">{item.sn}</span>
                                  {item.kodeItem && <span className="text-gray-500 ml-2">{item.kodeItem}</span>}
                                  {item.namaItem && <span className="text-gray-400 ml-1">- {item.namaItem}</span>}
                                </div>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => removeScannedItem(item.sn)}
                                  className="text-red-500 h-6 w-6 p-0"
                                >
                                  <X className="w-3 h-3" />
                                </Button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </TabsContent>

                    <TabsContent value="file" className="space-y-3">
                      <FormField
                        control={form.control}
                        name="file"
                        render={({ field: { value, onChange, ...field } }) => (
                          <FormItem>
                            <FormLabel className="text-gray-700 dark:text-gray-300">
                              Import File (.csv, .xlsx, .xls)
                            </FormLabel>
                            <FormControl>
                              <Input
                                type="file"
                                accept=".csv,.xlsx,.xls"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  if (file) {
                                    onChange(file);
                                    setTransferFile(file);
                                  }
                                }}
                                className="cursor-pointer"
                                {...field}
                              />
                            </FormControl>
                            {transferFile && (
                              <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                                Selected: {transferFile.name} ({(transferFile.size / 1024).toFixed(1)} KB)
                              </p>
                            )}
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <p className="text-xs text-gray-500">
                        Required columns: sn, kode_item, nama_item (optional), qty
                      </p>
                    </TabsContent>
                  </Tabs>
                )}
              </div>

              <div className="flex justify-end space-x-4 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowTransferModal(false)}
                  className="border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  className="bg-blue-600 hover:bg-blue-700 text-white"
                  disabled={createTransferWithFileMutation.isPending || createTransferWithItemsMutation.isPending}
                >
                  {(createTransferWithFileMutation.isPending || createTransferWithItemsMutation.isPending) ? "Creating..." : "Create Transfer"}
                </Button>
              </div>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* Transfer Import Modal */}
      <TransferImportModal
        isOpen={showImportModal}
        onClose={() => {
          setShowImportModal(false);
          setSelectedTransferId(null);
        }}
        transferId={selectedTransferId || 0}
        onImportComplete={() => {
          queryClient.invalidateQueries({ queryKey: ["/api/transfers"] });
        }}
      />

      {/* Transfer Details Modal */}
      <Dialog open={showDetailsModal} onOpenChange={setShowDetailsModal}>
        <DialogContent className="max-w-4xl bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700">
          <DialogHeader>
            <DialogTitle className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
              Transfer Details: {selectedTransferForDetails?.toNumber}
              {selectedTransferForDetails && (
                <Badge className={`${getTransferTypeBadge(selectedTransferForDetails.transferType || 'transfer_order').color} border-0`}>
                  {getTransferTypeBadge(selectedTransferForDetails.transferType || 'transfer_order').label}
                </Badge>
              )}
            </DialogTitle>
          </DialogHeader>

          {selectedTransferForDetails && (
            <TransferDetailsContent 
              transfer={selectedTransferForDetails} 
              stores={stores}
              onClose={() => setShowDetailsModal(false)}
              onDownloadPdf={() => downloadPdf(selectedTransferForDetails.toNumber)}
              currentUserNik={user?.sub}
              currentUserRole={user?.role}
            />
          )}
        </DialogContent>
      </Dialog>

    </div>
  );
}

function CompanySignDialog({ open, onOpenChange, transferNumber, savedSignature, onSign }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  transferNumber: string;
  savedSignature: string | null;
  onSign: (sig: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700">
        <DialogHeader>
          <DialogTitle className="text-gray-900 dark:text-white">Sign for PT. Rancang Indah Sentosa</DialogTitle>
          <DialogDescription>Sign this transfer ({transferNumber}) on behalf of the company</DialogDescription>
        </DialogHeader>
        <SignaturePad
          savedSignature={savedSignature}
          onSign={onSign}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

const transferEditSchema = z.object({
  dariGudang: z.string().min(1, "From store is required"),
  keGudang: z.string().min(1, "To store is required"),
  tanggal: z.string().min(1, "Date is required")
});

const itemEditSchema = z.object({
  kodeItem: z.string().min(1, "Item code is required"),
  namaItem: z.string().min(1, "Item name is required"),
  sn: z.string().optional(),
  qty: z.number().min(1, "Quantity must be at least 1")
});

// GET /api/transfers/:toNumber/signatures exposes signature presence, not image data.
interface TransferSignatureStatus {
  creatorNik: string | null;
  creatorName: string | null;
  creatorRole: string | null;
  creatorSignature: boolean;
  supervisorNik: string | null;
  supervisorName: string | null;
  supervisorSignature: boolean;
  adminSignature: boolean;
  confirmedAt: string | null;
  confirmedBy: string | null;
  confirmerName: string | null;
  currentStep: "spg" | "supervisor" | "company" | "complete";
}

function TransferDetailsContent({ transfer, stores, onClose, onDownloadPdf, currentUserNik, currentUserRole }: { 
  transfer: any, 
  stores: any[] | undefined, 
  onClose: () => void,
  onDownloadPdf: () => void,
  currentUserNik?: string,
  currentUserRole?: string
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [editingItemId, setEditingItemId] = useState<number | null>(null);
  const [showAddItem, setShowAddItem] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showDetailScanner, setShowDetailScanner] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: signatureStatus } = useQuery<TransferSignatureStatus>({
    queryKey: ['/api/transfers', transfer.toNumber, 'signatures'],
    enabled: !!transfer.toNumber,
  });

  const canSpgSign = signatureStatus && signatureStatus.currentStep === 'spg' && 
    (currentUserRole === 'SPG' || currentUserRole === 'System Administrator');

  const canConfirm = signatureStatus && signatureStatus.currentStep === 'supervisor' && (
    currentUserRole === 'System Administrator' ||
    (currentUserRole === 'Supervisor' && (!signatureStatus.supervisorNik || signatureStatus.supervisorNik === currentUserNik)) ||
    (currentUserRole === 'Store Supervisor' && (!signatureStatus.supervisorNik || signatureStatus.supervisorNik === currentUserNik))
  );

  const { data: eligibleSignerNiks } = useQuery<string[]>({
    queryKey: ['/api/company-signers/eligible'],
    enabled: !!currentUserNik,
  });

  const canCompanySign = signatureStatus && signatureStatus.currentStep === 'company' &&
    currentUserNik && eligibleSignerNiks && eligibleSignerNiks.includes(currentUserNik);

  const [showSpgSignPad, setShowSpgSignPad] = useState(false);
  const [showCompanySignPad, setShowCompanySignPad] = useState(false);
  const [showSupervisorSignPad, setShowSupervisorSignPad] = useState(false);

  const { data: detailSavedSignature } = useQuery<{ signature: string | null }>({
    queryKey: ['/api/staff', currentUserNik, 'signature'],
    enabled: !!currentUserNik && (showCompanySignPad || showSpgSignPad || showSupervisorSignPad),
  });

  const spgSignMutation = useMutation({
    mutationFn: async (signature: string) => {
      const res = await apiRequest('POST', `/api/transfers/${transfer.toNumber}/spg-sign`, { signature });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || 'Failed to sign');
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/transfers', transfer.toNumber, 'signatures'] });
      setShowSpgSignPad(false);
      toast({ title: "Signed", description: "SPG signature applied successfully" });
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const supervisorSignMutation = useMutation({
    mutationFn: async (signature: string) => {
      const res = await apiRequest('POST', `/api/transfers/${transfer.toNumber}/confirm`, { signature });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || 'Failed to confirm');
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/transfers', transfer.toNumber, 'signatures'] });
      setShowSupervisorSignPad(false);
      toast({ title: "Confirmed", description: "Supervisor confirmation applied successfully" });
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const companySignMutation = useMutation({
    mutationFn: async (signature: string) => {
      const res = await apiRequest('POST', `/api/transfers/${transfer.toNumber}/company-sign`, { signature });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || 'Failed to sign');
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/transfers', transfer.toNumber, 'signatures'] });
      setShowCompanySignPad(false);
      toast({ title: "Signed", description: "Company signature applied successfully" });
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const { data: transferItems, isLoading: itemsLoading } = useQuery({
    queryKey: ['/api/transfers', transfer.toNumber, 'items'],
    enabled: !!transfer.toNumber,
    staleTime: 0,
    refetchOnMount: 'always' as const,
  });

  const filteredItems = transferItems && Array.isArray(transferItems) 
    ? transferItems.filter((item: any) => {
        if (!searchQuery.trim()) return true;
        const query = searchQuery.toLowerCase().trim();
        return (item.kodeItem || '').toLowerCase().includes(query) ||
               (item.namaItem || '').toLowerCase().includes(query) ||
               (item.sn || '').toLowerCase().includes(query);
      })
    : [];

  const transferForm = useForm<z.infer<typeof transferEditSchema>>({
    resolver: zodResolver(transferEditSchema),
    defaultValues: {
      dariGudang: transfer.dariGudang,
      keGudang: transfer.keGudang,
      tanggal: transfer.tanggal
    }
  });

  const itemForm = useForm<z.infer<typeof itemEditSchema>>({
    resolver: zodResolver(itemEditSchema),
    defaultValues: { kodeItem: '', namaItem: '', sn: '', qty: 1 }
  });

  const fromStore = stores?.find((s: any) => s.kodeGudang === transfer.dariGudang);
  const toStore = stores?.find((s: any) => s.kodeGudang === transfer.keGudang);

  const updateTransferMutation = useMutation({
    mutationFn: async (data: z.infer<typeof transferEditSchema>) => {
      return await apiRequest('PUT', `/api/transfers/${transfer.toNumber}`, data);
    },
    onSuccess: () => {
      toast({ title: "Success", description: "Transfer updated" });
      queryClient.invalidateQueries({ queryKey: ['/api/transfers'] });
      setIsEditing(false);
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to update", variant: "destructive" });
    }
  });

  const updateItemMutation = useMutation({
    mutationFn: async ({ itemId, data }: { itemId: number, data: any }) => {
      return await apiRequest('PUT', `/api/transfers/${transfer.toNumber}/items/${itemId}`, data);
    },
    onSuccess: () => {
      toast({ title: "Success", description: "Item updated" });
      queryClient.invalidateQueries({ queryKey: ['/api/transfers', transfer.toNumber, 'items'] });
      setEditingItemId(null);
      itemForm.reset();
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to update item", variant: "destructive" });
    }
  });

  const addItemMutation = useMutation({
    mutationFn: async (data: any) => {
      return await apiRequest('POST', `/api/transfers/${transfer.toNumber}/items`, data);
    },
    onSuccess: () => {
      toast({ title: "Success", description: "Item added" });
      queryClient.invalidateQueries({ queryKey: ['/api/transfers', transfer.toNumber, 'items'] });
      setShowAddItem(false);
      itemForm.reset();
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to add item", variant: "destructive" });
    }
  });

  const deleteItemMutation = useMutation({
    mutationFn: async (itemId: number) => {
      return await apiRequest('DELETE', `/api/transfers/${transfer.toNumber}/items/${itemId}`);
    },
    onSuccess: () => {
      toast({ title: "Success", description: "Item deleted" });
      queryClient.invalidateQueries({ queryKey: ['/api/transfers', transfer.toNumber, 'items'] });
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to delete item", variant: "destructive" });
    }
  });

  const handleScanAddItem = async (decodedText: string) => {
    try {
      const sourceStore = transfer.dariGudang;
      const response = await fetch(`/api/transfers/lookup-barcode?sn=${encodeURIComponent(decodedText)}${sourceStore ? `&store=${encodeURIComponent(sourceStore)}` : ''}`, {
        headers: { 'Authorization': `Bearer ${localStorage.getItem('accessToken') || ''}` },
        credentials: 'include',
      });
      
      let kodeItem = '', namaItem = '';
      if (response.ok) {
        const match = await response.json();
        kodeItem = match.kodeItem || '';
        namaItem = match.namaItem || '';
      }
      
      await addItemMutation.mutateAsync({
        sn: decodedText,
        kodeItem,
        namaItem,
        qty: 1,
      });
      
      toast({ title: "Scanned", description: namaItem ? `${namaItem} added` : `Item ${decodedText} added` });
    } catch {
      toast({ title: "Error", description: "Failed to add scanned item", variant: "destructive" });
    }
  };

  const startEditingItem = (item: any) => {
    setEditingItemId(item.toItemListId);
    itemForm.reset({ kodeItem: item.kodeItem, namaItem: item.namaItem, sn: item.sn || '', qty: item.qty });
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Transfer Information</h3>
        <div className="flex space-x-2">
          <Button variant="outline" size="sm" onClick={onDownloadPdf}>
            <FileDown className="w-4 h-4 mr-2" />
            Download PDF
          </Button>
          {!isEditing ? (
            <Button variant="outline" size="sm" onClick={() => setIsEditing(true)}>
              <Edit className="w-4 h-4 mr-2" />
              Edit
            </Button>
          ) : (
            <div className="flex space-x-2">
              <Button variant="outline" size="sm" onClick={() => { setIsEditing(false); transferForm.reset(); }}>
                <X className="w-4 h-4 mr-2" />
                Cancel
              </Button>
              <Button size="sm" onClick={transferForm.handleSubmit((data) => updateTransferMutation.mutate(data))} disabled={updateTransferMutation.isPending}>
                <Save className="w-4 h-4 mr-2" />
                Save
              </Button>
            </div>
          )}
        </div>
      </div>

      {isEditing ? (
        <Form {...transferForm}>
          <form className="grid grid-cols-2 gap-6">
            <div className="space-y-4">
              <FormField
                control={transferForm.control}
                name="dariGudang"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>From Store</FormLabel>
                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                      <FormControl>
                        <SelectTrigger><SelectValue placeholder="Select from store" /></SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {stores?.map((store) => (
                          <SelectItem key={store.kodeGudang} value={store.kodeGudang}>
                            {store.namaGudang} ({store.kodeGudang})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={transferForm.control}
                name="tanggal"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Date</FormLabel>
                    <FormControl>
                      <Input type="date" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <div className="space-y-4">
              <FormField
                control={transferForm.control}
                name="keGudang"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>To Store</FormLabel>
                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                      <FormControl>
                        <SelectTrigger><SelectValue placeholder="Select to store" /></SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {stores?.map((store) => (
                          <SelectItem key={store.kodeGudang} value={store.kodeGudang}>
                            {store.namaGudang} ({store.kodeGudang})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div>
                <Label className="text-sm font-medium text-gray-500 dark:text-gray-400">TO Number</Label>
                <p className="text-lg font-semibold text-gray-900 dark:text-white">{transfer.toNumber}</p>
              </div>
            </div>
          </form>
        </Form>
      ) : (
        <div className="grid grid-cols-2 gap-6">
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium text-gray-500 dark:text-gray-400">From Store</label>
              <p className="text-lg font-semibold text-gray-900 dark:text-white">{fromStore?.namaGudang || transfer.dariGudang}</p>
              <p className="text-sm text-gray-500">{transfer.dariGudang}</p>
            </div>
            <div>
              <label className="text-sm font-medium text-gray-500 dark:text-gray-400">Date</label>
              <p className="text-lg font-semibold text-gray-900 dark:text-white">{transfer.tanggal}</p>
            </div>
            {transfer.returnReason && (
              <div>
                <label className="text-sm font-medium text-gray-500 dark:text-gray-400">Return Reason</label>
                <p className="text-lg font-semibold text-gray-900 dark:text-white">
                  {RETURN_REASONS.find(r => r.value === transfer.returnReason)?.label || transfer.returnReason}
                </p>
              </div>
            )}
          </div>
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium text-gray-500 dark:text-gray-400">To Store</label>
              <p className="text-lg font-semibold text-gray-900 dark:text-white">{toStore?.namaGudang || transfer.keGudang}</p>
              <p className="text-sm text-gray-500">{transfer.keGudang}</p>
            </div>
            <div>
              <label className="text-sm font-medium text-gray-500 dark:text-gray-400">TO Number</label>
              <p className="text-lg font-semibold text-gray-900 dark:text-white">{transfer.toNumber}</p>
            </div>
            {transfer.notes && (
              <div>
                <label className="text-sm font-medium text-gray-500 dark:text-gray-400">Notes</label>
                <p className="text-sm text-gray-700 dark:text-gray-300">{transfer.notes}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {signatureStatus && (
        <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-4">
          <div className="flex justify-between items-center mb-3">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white flex items-center gap-2">
              <PenTool className="w-5 h-5" /> Signatures & Confirmation
            </h3>
            {signatureStatus.currentStep === 'complete' && (
              <Badge className="bg-green-100 text-green-700 border-0">All Signed</Badge>
            )}
          </div>
          <div className="grid grid-cols-3 gap-4">
            <div className={cn(
              "text-center p-3 rounded-lg border-2",
              signatureStatus.creatorSignature ? "bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800" :
              signatureStatus.currentStep === 'spg' ? "bg-blue-50 dark:bg-blue-900/20 border-blue-300 dark:border-blue-700" :
              "bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700"
            )}>
              <p className="text-xs font-semibold text-gray-400 mb-0.5">Step 1</p>
              <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">SPG</p>
              {signatureStatus.creatorSignature ? (
                <div className="flex items-center justify-center gap-1 text-green-600">
                  <CheckCircle className="w-5 h-5" />
                  <span className="text-sm font-medium">Signed</span>
                </div>
              ) : canSpgSign ? (
                <Button
                  size="sm"
                  className="bg-blue-600 hover:bg-blue-700 text-white"
                  onClick={() => setShowSpgSignPad(true)}
                >
                  <PenTool className="w-3 h-3 mr-1" />
                  Sign as SPG
                </Button>
              ) : (
                <div className="flex items-center justify-center gap-1 text-gray-400">
                  <Clock className="w-4 h-4" />
                  <span className="text-sm">Waiting</span>
                </div>
              )}
              <p className="text-xs text-gray-500 mt-1">{signatureStatus.creatorName || '-'}</p>
            </div>
            <div className={cn(
              "text-center p-3 rounded-lg border-2",
              signatureStatus.supervisorSignature ? "bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800" :
              signatureStatus.currentStep === 'supervisor' ? "bg-blue-50 dark:bg-blue-900/20 border-blue-300 dark:border-blue-700" :
              "bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700"
            )}>
              <p className="text-xs font-semibold text-gray-400 mb-0.5">Step 2</p>
              <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Supervisor Area</p>
              {signatureStatus.supervisorSignature ? (
                <div className="flex items-center justify-center gap-1 text-green-600">
                  <CheckCircle className="w-5 h-5" />
                  <span className="text-sm font-medium">Confirmed</span>
                </div>
              ) : canConfirm ? (
                <Button
                  size="sm"
                  className="bg-blue-600 hover:bg-blue-700 text-white"
                  onClick={() => setShowSupervisorSignPad(true)}
                >
                  <PenTool className="w-3 h-3 mr-1" />
                  Confirm & Sign
                </Button>
              ) : (
                <div className="flex items-center justify-center gap-1 text-gray-400">
                  <Clock className="w-4 h-4" />
                  <span className="text-sm">{signatureStatus.currentStep === 'spg' ? 'Waiting for SPG' : 'Waiting'}</span>
                </div>
              )}
              <p className="text-xs text-gray-500 mt-1">{signatureStatus.supervisorName || (signatureStatus.supervisorNik ? `NIK: ${signatureStatus.supervisorNik}` : 'Not assigned')}</p>
              {signatureStatus.confirmedAt && (
                <p className="text-xs text-gray-400 mt-0.5">
                  {new Date(signatureStatus.confirmedAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                </p>
              )}
            </div>
            <div className={cn(
              "text-center p-3 rounded-lg border-2",
              signatureStatus.adminSignature ? "bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800" :
              signatureStatus.currentStep === 'company' ? "bg-blue-50 dark:bg-blue-900/20 border-blue-300 dark:border-blue-700" :
              "bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700"
            )}>
              <p className="text-xs font-semibold text-gray-400 mb-0.5">Step 3</p>
              <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">PT. Rancang Indah Sentosa</p>
              {signatureStatus.adminSignature ? (
                <div className="flex items-center justify-center gap-1 text-green-600">
                  <CheckCircle className="w-5 h-5" />
                  <span className="text-sm font-medium">Signed</span>
                </div>
              ) : canCompanySign ? (
                <Button
                  size="sm"
                  className="bg-blue-600 hover:bg-blue-700 text-white"
                  onClick={() => setShowCompanySignPad(true)}
                >
                  <PenTool className="w-3 h-3 mr-1" />
                  Sign for Company
                </Button>
              ) : (
                <div className="flex items-center justify-center gap-1 text-gray-400">
                  <Clock className="w-4 h-4" />
                  <span className="text-sm">{signatureStatus.currentStep !== 'company' ? 'Waiting for previous steps' : 'Waiting'}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Transfer Items */}
      <div>
        <div className="flex justify-between items-center mb-4">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
            Items {transferItems && Array.isArray(transferItems) ? `(${transferItems.length})` : ''}
          </h3>
          <div className="flex space-x-2">
            {transfer.transferType !== 'transfer_order' && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowDetailScanner(!showDetailScanner)}
              >
                <ScanLine className="w-4 h-4 mr-2" />
                {showDetailScanner ? "Close Scanner" : "Scan"}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setShowAddItem(true);
                itemForm.reset({ kodeItem: '', namaItem: '', sn: '', qty: 1 });
              }}
            >
              <Plus className="w-4 h-4 mr-2" />
              Add Item
            </Button>
          </div>
        </div>

        {showDetailScanner && (
          <div className="mb-4">
            <BarcodeScanner
              onScan={handleScanAddItem}
              onError={(err) => toast({ title: "Scanner Error", description: err, variant: "destructive" })}
              continuous={true}
            />
          </div>
        )}
        
        <div className="mb-4">
          <Input
            placeholder="Search by item code, name, or serial number..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full"
          />
          {searchQuery && filteredItems.length !== (Array.isArray(transferItems) ? transferItems.length : 0) && (
            <p className="text-sm text-gray-500 mt-1">
              Showing {filteredItems.length} of {Array.isArray(transferItems) ? transferItems.length : 0} items
            </p>
          )}
        </div>
        
        {itemsLoading ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="animate-pulse bg-gray-100 dark:bg-gray-800 rounded-lg p-4">
                <div className="flex justify-between">
                  <div className="space-y-2">
                    <Skeleton className="w-32 h-4" />
                    <Skeleton className="w-48 h-3" />
                  </div>
                  <Skeleton className="w-16 h-4" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredItems.length > 0 ? (
          <div className="space-y-3 max-h-60 overflow-y-auto">
            {filteredItems.map((item: any, index: number) => (
              <div key={item.toItemListId || index} className="p-4 bg-gray-50 dark:bg-gray-800 rounded-lg">
                {editingItemId === item.toItemListId ? (
                  <Form {...itemForm}>
                    <form onSubmit={itemForm.handleSubmit((data) => updateItemMutation.mutate({ itemId: item.toItemListId, data }))} className="space-y-3">
                      <div className="grid grid-cols-4 gap-3">
                        <FormField control={itemForm.control} name="kodeItem" render={({ field }) => (
                          <FormItem><FormLabel>Item Code</FormLabel><FormControl><Input {...field} /></FormControl><FormMessage /></FormItem>
                        )} />
                        <FormField control={itemForm.control} name="namaItem" render={({ field }) => (
                          <FormItem><FormLabel>Item Name</FormLabel><FormControl><Input {...field} /></FormControl><FormMessage /></FormItem>
                        )} />
                        <FormField control={itemForm.control} name="sn" render={({ field }) => (
                          <FormItem><FormLabel>Serial Number</FormLabel><FormControl><Input {...field} /></FormControl><FormMessage /></FormItem>
                        )} />
                        <FormField control={itemForm.control} name="qty" render={({ field }) => (
                          <FormItem><FormLabel>Qty</FormLabel><FormControl>
                            <Input type="number" {...field} onChange={(e) => field.onChange(parseInt(e.target.value))} />
                          </FormControl><FormMessage /></FormItem>
                        )} />
                      </div>
                      <div className="flex space-x-2">
                        <Button type="submit" size="sm" disabled={updateItemMutation.isPending}><Save className="w-4 h-4 mr-2" />Save</Button>
                        <Button type="button" variant="outline" size="sm" onClick={() => { setEditingItemId(null); itemForm.reset(); }}><X className="w-4 h-4 mr-2" />Cancel</Button>
                      </div>
                    </form>
                  </Form>
                ) : (
                  <div className="flex justify-between items-center">
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-gray-900 dark:text-white">
                        {item.kodeItem || (item.sn ? `S/N: ${item.sn}` : `Item #${index + 1}`)}
                      </p>
                      {item.namaItem ? (
                        <p className="text-sm text-gray-600 dark:text-gray-300">{item.namaItem}</p>
                      ) : (
                        <p className="text-sm text-gray-400 dark:text-gray-500 italic">No item name available</p>
                      )}
                      {item.sn && item.kodeItem && <p className="text-xs text-gray-500 dark:text-gray-400">S/N: {item.sn}</p>}
                    </div>
                    <div className="flex items-center space-x-3">
                      <p className="font-semibold text-gray-900 dark:text-white">Qty: {item.qty}</p>
                      <div className="flex space-x-1">
                        <Button variant="outline" size="sm" onClick={() => startEditingItem(item)}>
                          <Edit className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                          onClick={() => { if (confirm('Delete this item?')) deleteItemMutation.mutate(item.toItemListId); }}
                          disabled={deleteItemMutation.isPending}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}

            {showAddItem && (
              <div className="p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg border-2 border-blue-200 dark:border-blue-800">
                <Form {...itemForm}>
                  <form onSubmit={itemForm.handleSubmit((data) => addItemMutation.mutate(data))} className="space-y-3">
                    <div className="grid grid-cols-4 gap-3">
                      <FormField control={itemForm.control} name="kodeItem" render={({ field }) => (
                        <FormItem><FormLabel>Item Code</FormLabel><FormControl><Input {...field} /></FormControl><FormMessage /></FormItem>
                      )} />
                      <FormField control={itemForm.control} name="namaItem" render={({ field }) => (
                        <FormItem><FormLabel>Item Name</FormLabel><FormControl><Input {...field} /></FormControl><FormMessage /></FormItem>
                      )} />
                      <FormField control={itemForm.control} name="sn" render={({ field }) => (
                        <FormItem><FormLabel>Serial Number</FormLabel><FormControl><Input {...field} /></FormControl><FormMessage /></FormItem>
                      )} />
                      <FormField control={itemForm.control} name="qty" render={({ field }) => (
                        <FormItem><FormLabel>Qty</FormLabel><FormControl>
                          <Input type="number" {...field} onChange={(e) => field.onChange(parseInt(e.target.value))} />
                        </FormControl><FormMessage /></FormItem>
                      )} />
                    </div>
                    <div className="flex space-x-2">
                      <Button type="submit" size="sm" disabled={addItemMutation.isPending}><Save className="w-4 h-4 mr-2" />Add</Button>
                      <Button type="button" variant="outline" size="sm" onClick={() => { setShowAddItem(false); itemForm.reset(); }}><X className="w-4 h-4 mr-2" />Cancel</Button>
                    </div>
                  </form>
                </Form>
              </div>
            )}
          </div>
        ) : (
          <div className="text-center py-8 text-gray-500 dark:text-gray-400">
            <p>No items in this transfer order</p>
            {!showAddItem && (
              <Button variant="outline" size="sm" className="mt-2" onClick={() => { setShowAddItem(true); itemForm.reset({ kodeItem: '', namaItem: '', sn: '', qty: 1 }); }}>
                <Plus className="w-4 h-4 mr-2" />
                Add First Item
              </Button>
            )}
            {showAddItem && (
              <div className="mt-4 p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg border-2 border-blue-200 dark:border-blue-800 text-left">
                <Form {...itemForm}>
                  <form onSubmit={itemForm.handleSubmit((data) => addItemMutation.mutate(data))} className="space-y-3">
                    <div className="grid grid-cols-4 gap-3">
                      <FormField control={itemForm.control} name="kodeItem" render={({ field }) => (
                        <FormItem><FormLabel>Item Code</FormLabel><FormControl><Input {...field} /></FormControl><FormMessage /></FormItem>
                      )} />
                      <FormField control={itemForm.control} name="namaItem" render={({ field }) => (
                        <FormItem><FormLabel>Item Name</FormLabel><FormControl><Input {...field} /></FormControl><FormMessage /></FormItem>
                      )} />
                      <FormField control={itemForm.control} name="sn" render={({ field }) => (
                        <FormItem><FormLabel>Serial Number</FormLabel><FormControl><Input {...field} /></FormControl><FormMessage /></FormItem>
                      )} />
                      <FormField control={itemForm.control} name="qty" render={({ field }) => (
                        <FormItem><FormLabel>Qty</FormLabel><FormControl>
                          <Input type="number" {...field} onChange={(e) => field.onChange(parseInt(e.target.value))} />
                        </FormControl><FormMessage /></FormItem>
                      )} />
                    </div>
                    <div className="flex space-x-2">
                      <Button type="submit" size="sm" disabled={addItemMutation.isPending}><Save className="w-4 h-4 mr-2" />Add</Button>
                      <Button type="button" variant="outline" size="sm" onClick={() => { setShowAddItem(false); itemForm.reset(); }}><X className="w-4 h-4 mr-2" />Cancel</Button>
                    </div>
                  </form>
                </Form>
              </div>
            )}
          </div>
        )}
      </div>

      <Dialog open={showSpgSignPad} onOpenChange={setShowSpgSignPad}>
        <DialogContent className="max-w-lg bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700">
          <DialogHeader>
            <DialogTitle className="text-gray-900 dark:text-white">Sign as SPG</DialogTitle>
            <DialogDescription>Sign this transfer ({transfer.toNumber}) as SPG</DialogDescription>
          </DialogHeader>
          <SignaturePad
            savedSignature={detailSavedSignature?.signature || null}
            onSign={(sig) => spgSignMutation.mutate(sig)}
            onCancel={() => setShowSpgSignPad(false)}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={showSupervisorSignPad} onOpenChange={setShowSupervisorSignPad}>
        <DialogContent className="max-w-lg bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700">
          <DialogHeader>
            <DialogTitle className="text-gray-900 dark:text-white">Confirm & Sign as Supervisor</DialogTitle>
            <DialogDescription>Confirm transfer {transfer.toNumber} with your signature</DialogDescription>
          </DialogHeader>
          <SignaturePad
            savedSignature={detailSavedSignature?.signature || null}
            onSign={(sig) => supervisorSignMutation.mutate(sig)}
            onCancel={() => setShowSupervisorSignPad(false)}
          />
        </DialogContent>
      </Dialog>

      <CompanySignDialog
        open={showCompanySignPad}
        onOpenChange={setShowCompanySignPad}
        transferNumber={transfer.toNumber}
        savedSignature={detailSavedSignature?.signature || null}
        onSign={(sig) => companySignMutation.mutate(sig)}
      />
    </div>
  );
}
