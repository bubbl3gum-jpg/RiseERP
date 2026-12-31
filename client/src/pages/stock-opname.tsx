import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { useGlobalStore } from "@/hooks/useGlobalStore";
import { isUnauthorizedError } from "@/lib/authUtils";
import { apiRequest } from "@/lib/queryClient";
import { Sidebar } from "@/components/sidebar";
import { ImportModal } from "@/components/import-modal";
import { BarcodeScanner } from "@/components/barcode-scanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Camera, Keyboard, X, Package, Check, AlertTriangle } from "lucide-react";
import { insertStockOpnameSchema, insertSoItemListSchema } from "@shared/schema";
import { z } from "zod";

type InsertStockOpname = z.infer<typeof insertStockOpnameSchema>;
type InsertSoItemList = z.infer<typeof insertSoItemListSchema>;

interface ScannedItem {
  sn: string;
  kodeItem: string;
  namaItem: string;
  qty: number;
  found: boolean;
}

export default function StockOpname() {
  const { toast } = useToast();
  const { isAuthenticated, isLoading } = useAuth();
  const queryClient = useQueryClient();
  const { effectiveStoreId, scopeType, isStoreLocked, allowedStoreFilter } = useGlobalStore();
  const [selectedStore, setSelectedStore] = useState<string>('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showAddItemModal, setShowAddItemModal] = useState(false);
  const [selectedSoId, setSelectedSoId] = useState<number | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [addItemTab, setAddItemTab] = useState<string>("manual");

  // Form states
  const [newSoDate, setNewSoDate] = useState(new Date().toISOString().split('T')[0]);
  const [itemSn, setItemSn] = useState('');
  const [itemKodeItem, setItemKodeItem] = useState('');
  const [itemNamaItem, setItemNamaItem] = useState('');
  const [itemQty, setItemQty] = useState('');

  const [scannedItems, setScannedItems] = useState<ScannedItem[]>([]);
  const [scanProcessing, setScanProcessing] = useState(false);

  // Redirect to home if not authenticated
  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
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
  }, [isAuthenticated, isLoading, toast]);

  // Get stores
  const { data: stores, isLoading: storesLoading } = useQuery<any[]>({
    queryKey: ["/api/stores"],
    retry: false,
  });

  // Get stock opname records
  const { data: stockOpnameList, isLoading: soLoading, error: soError } = useQuery<any[]>({
    queryKey: ["/api/stock-opname"],
    retry: false,
  });


  useEffect(() => {
    if (soError && isUnauthorizedError(soError as Error)) {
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
  }, [soError, toast]);

  useEffect(() => {
    if (effectiveStoreId && !selectedStore) {
      setSelectedStore(effectiveStoreId);
    }
  }, [effectiveStoreId]);

  // Create new stock opname
  const createSoMutation = useMutation({
    mutationFn: async (data: InsertStockOpname) => {
      return await apiRequest('POST', '/api/stock-opname', data);
    },
    onSuccess: () => {
      toast({
        title: "Success",
        description: "Stock opname created successfully",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/stock-opname"] });
      setShowCreateModal(false);
      setNewSoDate(new Date().toISOString().split('T')[0]);
    },
    onError: (error) => {
      if (isUnauthorizedError(error as Error)) {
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
      toast({
        title: "Error",
        description: "Failed to create stock opname",
        variant: "destructive",
      });
    },
  });

  // Add item to stock opname
  const addItemMutation = useMutation({
    mutationFn: async (data: InsertSoItemList) => {
      return await apiRequest('POST', '/api/stock-opname-items', data);
    },
    onSuccess: () => {
      toast({
        title: "Success",
        description: "Item added to stock opname successfully",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/stock-opname"] });
      setShowAddItemModal(false);
      setItemSn('');
      setItemKodeItem('');
      setItemNamaItem('');
      setItemQty('');
      setSelectedSoId(null);
    },
    onError: (error) => {
      if (isUnauthorizedError(error as Error)) {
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
      toast({
        title: "Error",
        description: "Failed to add item to stock opname",
        variant: "destructive",
      });
    },
  });

  const handleCreateSo = () => {
    if (!selectedStore || !newSoDate) {
      toast({
        title: "Error",
        description: "Please select store and date",
        variant: "destructive",
      });
      return;
    }

    createSoMutation.mutate({
      kodeGudang: selectedStore,
      tanggal: newSoDate,
    });
  };

  const handleAddItem = () => {
    if (!selectedSoId || !itemKodeItem || !itemQty) {
      toast({
        title: "Error",
        description: "Please fill in all required fields",
        variant: "destructive",
      });
      return;
    }

    addItemMutation.mutate({
      soId: selectedSoId,
      sn: itemSn || null,
      kodeItem: itemKodeItem,
      namaItem: itemNamaItem || null,
      qty: parseInt(itemQty),
    });
  };

  const handleBarcodeScan = async (decodedText: string) => {
    const sn = decodedText.trim();
    if (!sn) return;

    if (scannedItems.some(item => item.sn === sn)) {
      toast({ title: "Duplicate", description: `${sn} already scanned`, variant: "destructive" });
      return;
    }

    setScanProcessing(true);
    try {
      const res = await apiRequest('GET', `/api/transfers/lookup-barcode?sn=${encodeURIComponent(sn)}&store=${encodeURIComponent(selectedStore)}`);

      if (res.ok) {
        const data = await res.json();
        setScannedItems(prev => [...prev, {
          sn,
          kodeItem: data.kodeItem || "",
          namaItem: data.namaItem || data.namaBarang || "",
          qty: 1,
          found: true,
        }]);
      } else {
        setScannedItems(prev => [...prev, {
          sn,
          kodeItem: "",
          namaItem: "",
          qty: 1,
          found: false,
        }]);
        toast({ title: "Item not found in records", description: `SN: ${sn} — please fill in details manually` });
      }
    } catch {
      setScannedItems(prev => [...prev, {
        sn,
        kodeItem: "",
        namaItem: "",
        qty: 1,
        found: false,
      }]);
    }
    setScanProcessing(false);
  };

  const removeScannedItem = (index: number) => {
    setScannedItems(prev => prev.filter((_, i) => i !== index));
  };

  const updateScannedItem = (index: number, field: keyof ScannedItem, value: string | number) => {
    setScannedItems(prev => prev.map((item, i) => i === index ? { ...item, [field]: value } : item));
  };

  const addScannedItemsMutation = useMutation({
    mutationFn: async (items: ScannedItem[]) => {
      if (!selectedSoId) throw new Error("No stock opname selected");
      const results = [];
      for (const item of items) {
        if (!item.kodeItem) continue;
        const res = await apiRequest('POST', '/api/stock-opname-items', {
          soId: selectedSoId,
          sn: item.sn || null,
          kodeItem: item.kodeItem,
          namaItem: item.namaItem || null,
          qty: item.qty,
        });
        results.push(res);
      }
      return results;
    },
    onSuccess: (results) => {
      toast({ title: "Success", description: `${results.length} item(s) added to stock opname` });
      queryClient.invalidateQueries({ queryKey: ["/api/stock-opname"] });
      setScannedItems([]);
      setShowAddItemModal(false);
      setSelectedSoId(null);
    },
    onError: (error) => {
      if (isUnauthorizedError(error as Error)) {
        toast({ title: "Unauthorized", description: "You are logged out.", variant: "destructive" });
        setTimeout(() => { window.location.replace("/api/login"); }, 500);
        return;
      }
      toast({ title: "Error", description: "Failed to add scanned items", variant: "destructive" });
    },
  });

  const handleSubmitScannedItems = () => {
    const validItems = scannedItems.filter(item => item.kodeItem);
    if (validItems.length === 0) {
      toast({ title: "Error", description: "No items with item codes to add. Please fill in item codes for scanned items.", variant: "destructive" });
      return;
    }
    addScannedItemsMutation.mutate(validItems);
  };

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
      <div className="ml-64 flex-1">
        {/* Top Header */}
        <header className="bg-white/10 dark:bg-black/10 backdrop-blur-xl border-b border-white/20 dark:border-gray-800/50 px-6 py-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-3xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                Stock Opname
                {scopeType !== 'all' && (
                  <Badge variant="outline" className="text-xs font-normal">{scopeType === 'own' ? 'Own Store' : 'Assigned Stores'}</Badge>
                )}
              </h2>
              <p className="text-gray-600 dark:text-gray-400 mt-1">Physical inventory count and comparison</p>
            </div>
            <div className="flex items-center space-x-4">
              {/* Store Selection */}
              {stores && (
                <select 
                  className="px-4 py-2 bg-white/20 dark:bg-black/20 backdrop-blur-xl border border-white/20 dark:border-gray-800/50 rounded-xl text-gray-900 dark:text-white"
                  value={selectedStore}
                  onChange={(e) => setSelectedStore(e.target.value)}
                  disabled={isStoreLocked}
                  data-testid="select-store"
                >
                  {stores.filter((s: any) => allowedStoreFilter(s.kodeGudang)).map((store: any) => (
                    <option key={store.kodeGudang} value={store.kodeGudang}>
                      {store.namaGudang}
                    </option>
                  ))}
                </select>
              )}

              {/* Create Button */}
              <div className="flex space-x-3">
                
                <Dialog open={showCreateModal} onOpenChange={setShowCreateModal}>
                  <DialogTrigger asChild>
                    <Button 
                      className="bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white"
                      data-testid="button-new-stock-opname"
                    >
                      <i className="fas fa-plus mr-2"></i>
                      New Stock Opname
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700">
                    <DialogHeader>
                      <DialogTitle className="text-gray-900 dark:text-white">Create New Stock Opname</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4">
                      <div>
                        <Label htmlFor="so-date" className="text-gray-700 dark:text-gray-300">Date</Label>
                        <Input
                          id="so-date"
                          type="date"
                          value={newSoDate}
                          onChange={(e) => setNewSoDate(e.target.value)}
                          className="bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white"
                          data-testid="input-so-date"
                        />
                      </div>
                      
                      <div className="border-t border-gray-200 dark:border-gray-700 pt-4">
                        <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">
                          After creating the Stock Opname record, you can import items using CSV or Excel files.
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-500">
                          Required format: sn, kode_item, qty (nama_item will be auto-filled from reference sheet)
                        </p>
                      </div>
                      
                      <div className="flex justify-end space-x-2">
                        <Button 
                          variant="outline" 
                          onClick={() => setShowCreateModal(false)}
                          className="border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800"
                          data-testid="button-cancel-so"
                        >
                          Cancel
                        </Button>
                        <Button 
                          onClick={handleCreateSo}
                          disabled={createSoMutation.isPending}
                          className="bg-blue-600 hover:bg-blue-700 text-white dark:bg-blue-600 dark:hover:bg-blue-700"
                          data-testid="button-create-so"
                        >
                          {createSoMutation.isPending ? "Creating..." : "Create Stock Opname"}
                        </Button>
                      </div>
                    </div>
                  </DialogContent>
                </Dialog>
              </div>
            </div>
          </div>
        </header>

        {/* Stock Opname Content */}
        <main className="p-6 space-y-6">
          {/* Stock Opname List */}
          <Card className="bg-white/20 dark:bg-black/20 backdrop-blur-xl border border-white/20 dark:border-gray-800/50">
            <CardHeader>
              <CardTitle className="text-gray-900 dark:text-white">Stock Opname Records</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {soLoading ? (
                  Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="flex items-center justify-between p-4 bg-white/10 dark:bg-black/10 rounded-xl">
                      <div className="space-y-2">
                        <Skeleton className="w-32 h-4" />
                        <Skeleton className="w-24 h-3" />
                      </div>
                      <Skeleton className="w-20 h-8" />
                    </div>
                  ))
                ) : stockOpnameList && stockOpnameList.length > 0 ? (
                  stockOpnameList
                    .filter((so: any) => !selectedStore || so.kodeGudang === selectedStore)
                    .map((so: any) => (
                      <div 
                        key={so.soId} 
                        className="flex items-center justify-between p-4 bg-white/10 dark:bg-black/10 rounded-xl hover:bg-white/20 dark:hover:bg-black/20 transition-colors"
                        data-testid={`card-stock-opname-${so.soId}`}
                      >
                        <div>
                          <p className="text-sm font-medium text-gray-900 dark:text-white">
                            SO #{so.soId} - {so.kodeGudang}
                          </p>
                          <p className="text-xs text-gray-500 dark:text-gray-400">
                            Date: {so.tanggal}
                          </p>
                        </div>
                        <div className="flex items-center space-x-2">
                          <Badge variant="outline" className="text-blue-600 border-blue-600 dark:text-blue-400 dark:border-blue-400">
                            Active
                          </Badge>
                          <div className="flex space-x-2">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setSelectedSoId(so.soId);
                                setShowImportModal(true);
                              }}
                              className="border-emerald-600 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/20"
                              data-testid={`button-import-items-${so.soId}`}
                            >
                              <i className="fas fa-upload mr-1"></i>
                              Import
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setSelectedSoId(so.soId);
                                setAddItemTab("scan");
                                setScannedItems([]);
                                setShowAddItemModal(true);
                              }}
                              className="border-purple-600 text-purple-600 hover:bg-purple-50 dark:hover:bg-purple-900/20"
                              data-testid={`button-scan-items-${so.soId}`}
                            >
                              <Camera className="w-3.5 h-3.5 mr-1" />
                              Scan
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setSelectedSoId(so.soId);
                                setAddItemTab("manual");
                                setShowAddItemModal(true);
                              }}
                              data-testid={`button-add-item-${so.soId}`}
                            >
                              <Keyboard className="w-3.5 h-3.5 mr-1" />
                              Manual
                            </Button>
                          </div>
                        </div>
                      </div>
                    ))
                ) : (
                  <div className="text-center py-8">
                    <i className="fas fa-clipboard-check text-4xl text-gray-400 mb-4"></i>
                    <p className="text-gray-500 dark:text-gray-400">No stock opname records found</p>
                    <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">Create a new stock opname to start inventory counting</p>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

        </main>
      </div>

      {/* Add Item Modal with Tabs */}
      <Dialog open={showAddItemModal} onOpenChange={(open) => {
        setShowAddItemModal(open);
        if (!open) {
          setItemSn(''); setItemKodeItem(''); setItemNamaItem(''); setItemQty('');
          setScannedItems([]);
          setScanProcessing(false);
          setSelectedSoId(null);
        }
      }}>
        <DialogContent className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white shadow-2xl max-w-2xl max-h-[85vh]">
          <DialogHeader>
            <DialogTitle>Add Items to Stock Opname #{selectedSoId}</DialogTitle>
            <DialogDescription>Add items manually or scan barcodes with your camera</DialogDescription>
          </DialogHeader>
          <Tabs value={addItemTab} onValueChange={setAddItemTab}>
            <TabsList className="grid grid-cols-2 w-full">
              <TabsTrigger value="manual" className="flex items-center gap-1.5">
                <Keyboard className="w-4 h-4" />
                Manual Entry
              </TabsTrigger>
              <TabsTrigger value="scan" className="flex items-center gap-1.5">
                <Camera className="w-4 h-4" />
                Scan Barcode
              </TabsTrigger>
            </TabsList>

            <TabsContent value="manual" className="space-y-4 mt-4">
              <div>
                <Label htmlFor="item-sn">Serial Number (Optional)</Label>
                <Input id="item-sn" value={itemSn} onChange={(e) => setItemSn(e.target.value)} placeholder="Enter serial number" data-testid="input-item-sn" />
              </div>
              <div>
                <Label htmlFor="item-code">Item Code *</Label>
                <Input id="item-code" value={itemKodeItem} onChange={(e) => setItemKodeItem(e.target.value)} placeholder="Enter item code" data-testid="input-item-code" />
              </div>
              <div>
                <Label htmlFor="item-name">Item Name</Label>
                <Input id="item-name" value={itemNamaItem} onChange={(e) => setItemNamaItem(e.target.value)} placeholder="Enter item name" data-testid="input-item-name" />
              </div>
              <div>
                <Label htmlFor="item-qty">Physical Count Quantity *</Label>
                <Input id="item-qty" type="number" value={itemQty} onChange={(e) => setItemQty(e.target.value)} placeholder="Enter counted quantity" data-testid="input-item-qty" />
              </div>
              <div className="flex justify-end space-x-2">
                <Button variant="outline" onClick={() => { setShowAddItemModal(false); setItemSn(''); setItemKodeItem(''); setItemNamaItem(''); setItemQty(''); setSelectedSoId(null); }} data-testid="button-cancel-add-item">
                  Cancel
                </Button>
                <Button onClick={handleAddItem} disabled={addItemMutation.isPending} data-testid="button-add-item">
                  {addItemMutation.isPending ? "Adding..." : "Add Item"}
                </Button>
              </div>
            </TabsContent>

            <TabsContent value="scan" className="space-y-4 mt-4">
              <BarcodeScanner
                onScan={handleBarcodeScan}
                onError={(msg) => toast({ title: "Scanner Error", description: msg, variant: "destructive" })}
                continuous={true}
              />

              {scanProcessing && (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <div className="w-4 h-4 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
                  Looking up item...
                </div>
              )}

              {scannedItems.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold">Scanned Items ({scannedItems.length})</h4>
                    <Button variant="ghost" size="sm" onClick={() => setScannedItems([])}>Clear All</Button>
                  </div>
                  <div className="max-h-64 overflow-y-auto space-y-2">
                    {scannedItems.map((item, index) => (
                      <div key={index} className={`flex items-start gap-3 p-3 rounded-lg border ${item.found ? 'border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-900/20' : 'border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-900/20'}`}>
                        <div className="shrink-0 mt-1">
                          {item.found ? (
                            <Check className="w-4 h-4 text-green-600" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 text-amber-600" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0 space-y-1.5">
                          <div className="flex items-center gap-2">
                            <Package className="w-3.5 h-3.5 text-muted-foreground" />
                            <span className="text-xs font-mono text-muted-foreground">{item.sn}</span>
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            <Input
                              value={item.kodeItem}
                              onChange={(e) => updateScannedItem(index, 'kodeItem', e.target.value)}
                              placeholder="Item Code *"
                              className="text-xs h-7"
                            />
                            <Input
                              value={item.namaItem}
                              onChange={(e) => updateScannedItem(index, 'namaItem', e.target.value)}
                              placeholder="Item Name"
                              className="text-xs h-7"
                            />
                            <Input
                              type="number"
                              value={item.qty}
                              onChange={(e) => updateScannedItem(index, 'qty', parseInt(e.target.value) || 1)}
                              placeholder="Qty"
                              className="text-xs h-7"
                              min={1}
                            />
                          </div>
                        </div>
                        <Button variant="ghost" size="sm" className="shrink-0 h-7 w-7 p-0" onClick={() => removeScannedItem(index)}>
                          <X className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-between items-center pt-2 border-t">
                    <span className="text-xs text-muted-foreground">
                      {scannedItems.filter(i => i.kodeItem).length} of {scannedItems.length} items have item codes
                    </span>
                    <Button
                      onClick={handleSubmitScannedItems}
                      disabled={addScannedItemsMutation.isPending || scannedItems.filter(i => i.kodeItem).length === 0}
                      className="bg-blue-600 hover:bg-blue-700"
                    >
                      {addScannedItemsMutation.isPending ? "Adding..." : `Add ${scannedItems.filter(i => i.kodeItem).length} Items`}
                    </Button>
                  </div>
                </div>
              )}

              {scannedItems.length === 0 && (
                <div className="text-center py-6 text-muted-foreground">
                  <Camera className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  <p className="text-sm">Start the camera and scan barcodes to add items</p>
                  <p className="text-xs mt-1">Scanned items will appear here for review before adding</p>
                </div>
              )}
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>

      {/* Import Modal */}
      <ImportModal
        isOpen={showImportModal}
        onClose={() => {
          setShowImportModal(false);
          setSelectedSoId(null);
        }}
        title={`Import Items for Stock Opname #${selectedSoId || ''}`}
        tableName="stock-opname-items"
        queryKey="/api/stock-opname"
        endpoint="/api/import"
        additionalData={{ soId: selectedSoId }}
        sampleData={[
          'sn (serial number, optional)',
          'kode_item (item code)',
          'qty (quantity counted)'
        ]}
      />
    </div>
  );
}