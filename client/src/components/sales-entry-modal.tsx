import { storeDate } from "@/lib/store-date";
import { invalidateSaleQueries } from "@/lib/sale-cache";
import { useState, useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useStoreAuth } from "@/hooks/useStoreAuth";
import { useGlobalStore } from "@/hooks/useGlobalStore";
import { isUnauthorizedError } from "@/lib/authUtils";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Search } from "lucide-react";

const salesFormSchema = z.object({
  kodeGudang: z.string()
    .min(1, "Store is required")
    .refine((val) => val !== 'ALL_STORE', {
      message: "Please select a specific store. Sales cannot be recorded for 'ALL_STORE'."
    }),
  tanggal: z.string().min(1, "Date is required"),
  serialNumber: z.string().refine(v => v.trim().length > 0, "Select an inventory item or enter its serial number"),
  kodeItem: z.string().min(1, "Item code is required"),
  namaItem: z.string().min(1, "Item name is required"),
  quantity: z.string().regex(/^[1-9]\d*$/, "Enter a positive whole number"),
  normalPrice: z.string().refine(v => Number.isFinite(Number(v)) && Number(v) > 0, "Enter a positive unit price"),
  discountType: z.string().optional(),
  finalPrice: z.string(),
  paymentMethod: z.string().min(1, "Payment method is required"),
  notes: z.string().optional(),
});

type SalesFormData = z.infer<typeof salesFormSchema>;

interface SalesEntryModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedStore?: string;
  editingSale?: any;
}

interface ItemLookup {
  serialNumber: string;
  kodeItem: string;
  namaItem: string;
  normalPrice: number;
  sp?: number;
  availableQuantity: number;
  kelompok?: string;
  family?: string;
  spDiscountPercentage?: number;
}

interface DiscountOption {
  discountId: number;
  discountName: string | null;
  discountType: string | null;
  discountAmount: string | null;
  startFrom?: string;
  endAt?: string;
}

export function SalesEntryModal({ isOpen, onClose, selectedStore, editingSale }: SalesEntryModalProps) {
  const { toast } = useToast();
  const { user, hasPermission } = useStoreAuth();
  const { scopeType, canSelectStore, allowedStoreFilter } = useGlobalStore();
  const queryClient = useQueryClient();
  
  // State for the search and selection
  const [searchMode, setSearchMode] = useState<'serial' | 'item' | 'manual'>('serial');
  const [searchQuery, setSearchQuery] = useState('');
  const [itemSearchResults, setItemSearchResults] = useState<ItemLookup[]>([]);
  const [selectedItemData, setSelectedItemData] = useState<ItemLookup | null>(null);
  const [availableQuantities, setAvailableQuantities] = useState<number[]>([]);
  const [applicableDiscounts, setApplicableDiscounts] = useState<DiscountOption[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const searchVersion = useRef(0);
  
  const form = useForm<SalesFormData>({
    resolver: zodResolver(salesFormSchema),
    defaultValues: editingSale ? {
      kodeGudang: editingSale.kodeGudang || selectedStore || "",
      tanggal: editingSale.tanggal || storeDate(),
      serialNumber: editingSale.serialNumber || "",
      kodeItem: editingSale.kodeItem || "",
      namaItem: editingSale.namaItem || editingSale.kodeItem || "",
      quantity: editingSale.quantity?.toString() || "1",
      normalPrice: editingSale.normalPrice?.toString() || editingSale.finalPrice?.toString() || "0",
      discountType: editingSale.discountType || "",
      finalPrice: editingSale.finalPrice?.toString() || "0",
      paymentMethod: editingSale.paymentMethod || "Cash",
      notes: editingSale.notes || "",
    } : {
      kodeGudang: selectedStore || "",
      tanggal: storeDate(),
      serialNumber: "",
      kodeItem: "",
      namaItem: "",
      quantity: "",
      normalPrice: "0",
      discountType: "",
      finalPrice: "0",
      paymentMethod: "Cash",
      notes: "",
    },
  });

  const activeStore = form.watch('kodeGudang') || selectedStore;
  
  const { data: storePaymentMethods = [] } = useQuery({
    queryKey: ['/api/store-edc', activeStore],
    queryFn: async () => {
      if (!activeStore || activeStore === 'ALL_STORE') return [];
      const res = await apiRequest('GET', `/api/store-edc/${activeStore}`);
      return res.json();
    },
    enabled: isOpen && !!activeStore && activeStore !== 'ALL_STORE',
  });

  const { data: storeConfig } = useQuery<{ storeType?: string }>({
    queryKey: ['/api/store-config', activeStore],
    queryFn: async () => {
      if (!activeStore || activeStore === 'ALL_STORE') return {};
      const res = await apiRequest('GET', `/api/store-config/${activeStore}`);
      return res.json();
    },
    enabled: isOpen && !!activeStore && activeStore !== 'ALL_STORE',
  });

  // Update form when selectedStore changes
  useEffect(() => {
    if (selectedStore) {
      form.setValue('kodeGudang', selectedStore);
    }
  }, [selectedStore, form]);

  // Invalidate requests from the previous session, including searches still in flight.
  useEffect(() => {
    searchVersion.current++;
    if (isOpen) {
      setIsSearching(false);
      setItemSearchResults([]);
      setAvailableQuantities([]);
      setApplicableDiscounts([]);
      setSearchQuery('');
      setSearchMode('serial');
      if (editingSale) {
        // When editing, populate form with existing data
        form.reset({
          kodeGudang: editingSale.kodeGudang || selectedStore || "",
          tanggal: editingSale.tanggal || storeDate(),
          serialNumber: editingSale.serialNumber || "",
          kodeItem: editingSale.kodeItem || "",
          namaItem: editingSale.namaItem || editingSale.kodeItem || "",
          quantity: editingSale.quantity?.toString() || "1",
          normalPrice: editingSale.normalPrice?.toString() || editingSale.finalPrice?.toString() || "0",
          discountType: editingSale.discountType || "",
          finalPrice: editingSale.finalPrice?.toString() || "0",
          paymentMethod: editingSale.paymentMethod || "Cash",
          notes: editingSale.notes || "",
        });
        // Set item data if available
        if (editingSale.kodeItem) {
          setSelectedItemData({
            kodeItem: editingSale.kodeItem,
            namaItem: editingSale.namaItem || editingSale.kodeItem,
            serialNumber: editingSale.serialNumber || "",
            normalPrice: editingSale.normalPrice || editingSale.finalPrice || 0,
            sp: 0,
            availableQuantity: 0, // Server validates stock on edit.
          });
        }
      } else {
        // When creating new, reset to empty form
        form.reset({
          kodeGudang: selectedStore || "",
          tanggal: storeDate(),
          serialNumber: "",
          kodeItem: "",
          namaItem: "",
          quantity: "",
          normalPrice: "0",
          discountType: "",
          finalPrice: "0",
          paymentMethod: "Cash",
          notes: "",
        });
        setSelectedItemData(null);
      }
    }
  }, [isOpen, selectedStore, editingSale, form]);

  // Get stores
  const { data: stores } = useQuery({
    queryKey: ["/api/stores"],
    retry: false,
  });

  // Ensure stores is an array
  const storesArray = Array.isArray(stores) ? stores : [];

  const currentStore = form.watch('kodeGudang');
  const currentItem = form.watch('kodeItem');
  
  const { data: storeDiscounts } = useQuery({
    queryKey: ["/api/store-discounts", currentStore],
    enabled: !!currentStore && isOpen,
    retry: false,
  });

  // Update applicable discounts when store discounts are fetched (for manual mode)
  useEffect(() => {
    if (storeDiscounts && Array.isArray(storeDiscounts) && (searchMode === 'manual' || editingSale)) {
      const activeDiscounts = storeDiscounts.filter((discount: any) => {
        const now = new Date();
        const startDate = discount.startFrom ? new Date(discount.startFrom) : null;
        const endDate = discount.endAt ? new Date(discount.endAt) : null;
        if (startDate && now < startDate) return false;
        if (endDate && now > endDate) return false;
        return true;
      });
      setApplicableDiscounts(activeDiscounts || []);
    }
  }, [storeDiscounts, searchMode, editingSale, isOpen]);

  function clearItem() {
    searchVersion.current++;
    setIsSearching(false);
    setSelectedItemData(null);
    setItemSearchResults([]);
    setAvailableQuantities([]);
    setApplicableDiscounts([]);
    form.setValue('serialNumber', '');
    form.setValue('kodeItem', '');
    form.setValue('namaItem', '');
    form.setValue('quantity', '');
    form.setValue('normalPrice', '0');
    form.setValue('finalPrice', '0');
    form.setValue('discountType', '');
  }

  const performSearch = async () => {
    if (!searchQuery.trim() || isSearching) return;
    if (!currentStore || currentStore === 'ALL_STORE') {
      form.setError('kodeGudang', { message: 'Choose a store before searching inventory.' });
      return;
    }

    clearItem();
    const version = searchVersion.current;
    setIsSearching(true);
    
    try {
      const store = form.getValues('kodeGudang');
      const searchType = searchMode;
      
      // Use the new inventory search endpoint with proper authentication
      const response = await apiRequest(
        'GET',
        `/api/inventory/search?store=${encodeURIComponent(store)}&query=${encodeURIComponent(searchQuery.trim())}&searchType=${searchType}`
      );

      const matchingItems: ItemLookup[] = await response.json();

      if (version !== searchVersion.current) return;
      if (matchingItems.length === 0) {
        toast({
          title: "No Items Found",
          description: `No items found matching "${searchQuery}" in store inventory`,
          variant: "destructive",
        });
      } else {
        setItemSearchResults(matchingItems);
        
        // Auto-select if only one match
        if (matchingItems.length === 1) {
          selectItem(matchingItems[0]);
        }
      }
      
    } catch (error) {
      if (version !== searchVersion.current) return;
      toast({
        title: "Error",
        description: "Failed to search store inventory. Please try again.",
        variant: "destructive",
      });
    } finally {
      if (version === searchVersion.current) setIsSearching(false);
    }
  };

  // Select an item and auto-fill form
  const selectItem = (item: ItemLookup) => {
    if (!item.kodeItem || !item.serialNumber) {
      toast({title: 'Incomplete inventory record', description: 'Add an item code and serial number to the inventory record first.', variant: 'destructive'});
      return;
    }
    setSelectedItemData(item);
    form.setValue('kodeItem', item.kodeItem);
    form.setValue('namaItem', item.namaItem || item.kodeItem);
    form.setValue('normalPrice', item.normalPrice ? item.normalPrice.toString() : '');
    form.setValue('serialNumber', item.serialNumber || '');
    form.setValue('discountType', '');
    
    // Set available quantities based on actual inventory
    const maxQty = item.availableQuantity || 1;
    setAvailableQuantities(maxQty <= 100 ? Array.from({ length: maxQty }, (_, i) => i + 1) : []);
    
    let discountOptions: DiscountOption[] = [];
    
    if (storeDiscounts && Array.isArray(storeDiscounts)) {
      const activeDiscounts = storeDiscounts.filter((discount: any) => {
        const now = new Date();
        const startDate = discount.startFrom ? new Date(discount.startFrom) : null;
        const endDate = discount.endAt ? new Date(discount.endAt) : null;
        
        if (startDate && now < startDate) return false;
        if (endDate && now > endDate) return false;
        
        return true;
      });
      
      discountOptions = activeDiscounts || [];
    }

    // Add SP as a discount option if it exists and is lower than normal price
    if (item.sp && item.spDiscountPercentage && item.spDiscountPercentage > 0) {
      const spDiscount: DiscountOption = {
        discountId: -1, // Special ID for SP discount
        discountName: `Special Price (SP)`,
        discountType: 'percentage',
        discountAmount: item.spDiscountPercentage.toString(),
      };
      discountOptions.unshift(spDiscount); // Add at the beginning
    }
    
    setApplicableDiscounts(discountOptions);
    
    // Default quantity to 1
    form.setValue('quantity', '1');
    calculateFinalPrice('1', item.normalPrice, '');
  };

  function calculateFinalPrice(quantity: string, unitPrice: number, discountId: string) {
    let total = Number(quantity) * unitPrice;
    const discount = applicableDiscounts.find(d => String(d.discountId) === discountId);
    // A historical discount might have expired. Never silently ignore its saved ID.
    if (discountId && !discount) {
      form.setValue('discountType', '');
      toast({title: 'Discount removed', description: 'Review the new price before saving. The previous discount is unavailable.'});
    }
    const amount = Number(discount?.discountAmount);
    if (discount?.discountType === 'percentage' && amount > 0) total -= total * amount / 100;
    if (discount?.discountType === 'amount' && amount > 0) total -= amount;
    form.setValue('finalPrice', String(Math.max(0, Math.round(total * 100) / 100)));
  }

  function handleQuantityChange(value: string) {
    form.setValue('quantity', value);
    calculateFinalPrice(value, Number(form.getValues('normalPrice')), form.getValues('discountType') || '');
  }

  function handleDiscountChange(value: string) {
    const discountId = value === 'none' ? '' : value;
    form.setValue('discountType', discountId);
    calculateFinalPrice(form.getValues('quantity'), Number(form.getValues('normalPrice')), discountId);
  }

  // Create or Update sale mutation
  const saveSaleMutation = useMutation({
    mutationFn: async (data: any) => {
      if (editingSale) {
        return apiRequest('PUT', `/api/sales/${editingSale.penjualanId}`, data);
      } else {
        return apiRequest('POST', '/api/sales', data);
      }
    },
    onSuccess: () => {
      toast({
        title: "Success",
        description: "Sale recorded successfully",
      });
      
      void invalidateSaleQueries(queryClient);
      onClose();
    },
    onError: (error: any) => {
      console.error('Sale creation error:', error);
      
      if (isUnauthorizedError(error)) {
        toast({
          title: "Session Expired",
          description: "Please log in again to continue",
          variant: "destructive",
        });
        return;
      }
      
      let errorMessage = error?.message || "Failed to record sale";
      try {
        const payload = JSON.parse(errorMessage.replace(/^\d+: /, ''));
        if (typeof payload.message === 'string') errorMessage = payload.message;
      } catch { /* Network errors are already plain text. */ }
      toast({
        title: "Error",
        description: errorMessage,
        variant: "destructive",
      });
    },
  });

  // Form submission
  const onSubmit = (data: SalesFormData) => {
    // Additional validation to prevent ALL_STORE sales
    if (data.kodeGudang === 'ALL_STORE') {
      toast({
        title: "Invalid Store Selection",
        description: "Sales cannot be recorded for 'ALL_STORE'. Please select a specific store from the list.",
        variant: "destructive",
      });
      return;
    }

    const submitData = {
      ...data,
      quantity: Number(data.quantity),
      normalPrice: parseFloat(data.normalPrice),
      finalPrice: parseFloat(data.finalPrice),
      discountType: data.discountType || null,
    };
    
    saveSaleMutation.mutate(submitData);
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold">
            {editingSale ? 'Edit Sale Transaction' : 'New Sale Entry'}
          </DialogTitle>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
            {/* Store and Date */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <FormField
                control={form.control}
                name="kodeGudang"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Store</FormLabel>
                    {canSelectStore ? (
                      // Users with store selection: Show dropdown selector
                      <Select disabled={!!editingSale} value={field.value} onValueChange={(value) => {
                        if (value === field.value) return;
                        clearItem();
                        setSearchQuery('');
                        form.setValue('paymentMethod', 'Cash');
                        field.onChange(value);
                      }}>
                        <FormControl>
                          <SelectTrigger data-testid="select-store">
                            <SelectValue placeholder="Select Store" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {storesArray
                            ?.filter((store: any) => 
                              store.kodeGudang && 
                              store.namaGudang && 
                              store.kodeGudang.trim() !== '' && 
                              store.namaGudang.trim() !== '' &&
                              store.kodeGudang !== 'ALL_STORE' &&
                              allowedStoreFilter(store.kodeGudang)
                            )
                            .map((store: any) => (
                            <SelectItem key={store.kodeGudang} value={store.kodeGudang}>
                              {store.namaGudang}
                            </SelectItem>
                          ))}
                          {storesArray?.filter((store: any) => 
                            store.kodeGudang && 
                            store.namaGudang && 
                            store.kodeGudang.trim() !== '' && 
                            store.namaGudang.trim() !== '' &&
                            store.kodeGudang !== 'ALL_STORE' &&
                            allowedStoreFilter(store.kodeGudang)
                          ).length === 0 && (
                            <div className="px-2 py-1.5 text-sm text-muted-foreground">
                              No stores available for sales entry
                            </div>
                          )}
                        </SelectContent>
                      </Select>
                    ) : (
                      // Individual store users: Show fixed store display
                      <FormControl>
                        <div className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background">
                          <span className="text-foreground">
                            {storesArray?.find((store: any) => store.kodeGudang === field.value)?.namaGudang || field.value}
                          </span>
                        </div>
                      </FormControl>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="tanggal"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Date</FormLabel>
                    <FormControl>
                      <Input type="date" {...field} data-testid="input-date" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {/* Search Section */}
            <Card>
              <CardContent className="pt-6">
                <Tabs value={searchMode} onValueChange={(v) => {
                  clearItem();
                  setSearchQuery('');
                  setSearchMode(v as typeof searchMode);
                }}>
                  <TabsList className="grid w-full grid-cols-3">
                    <TabsTrigger value="serial">Search by Serial Number</TabsTrigger>
                    <TabsTrigger value="item">Search by Item Details</TabsTrigger>
                    <TabsTrigger value="manual">Manual Entry</TabsTrigger>
                  </TabsList>
                  
                  <TabsContent value="serial" className="space-y-4">
                    <div className="flex gap-2">
                      <Input
                        placeholder="Enter serial number..."
                        value={searchQuery}
                        onChange={(e) => {
                          if (selectedItemData || itemSearchResults.length) clearItem();
                          setSearchQuery(e.target.value);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void performSearch();
                          }
                        }}
                        disabled={isSearching}
                        data-testid="input-serial-search"
                      />
                      <Button 
                        type="button"
                        onClick={performSearch}
                        disabled={isSearching || !searchQuery.trim()}
                      >
                        <Search className="h-4 w-4 mr-2" />
                        Search
                      </Button>
                    </div>
                  </TabsContent>
                  
                  <TabsContent value="item" className="space-y-4">
                    <div className="flex gap-2">
                      <Input
                        placeholder="Search by item code, name, family, or kelompok..."
                        value={searchQuery}
                        onChange={(e) => {
                          if (selectedItemData || itemSearchResults.length) clearItem();
                          setSearchQuery(e.target.value);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void performSearch();
                          }
                        }}
                        disabled={isSearching}
                        data-testid="input-item-search"
                      />
                      <Button 
                        type="button"
                        onClick={performSearch}
                        disabled={isSearching || !searchQuery.trim()}
                      >
                        <Search className="h-4 w-4 mr-2" />
                        Search
                      </Button>
                    </div>
                  </TabsContent>
                  
                  <TabsContent value="manual" className="space-y-4">
                    <p className="text-sm text-muted-foreground">
                      Enter the stock serial number and item details below.
                    </p>
                  </TabsContent>
                </Tabs>

                <FormField
                  control={form.control}
                  name="serialNumber"
                  render={({ field }) => (
                    <FormItem className="mt-3">
                      {searchMode === 'manual' ? (
                        <>
                          <FormLabel>Stock serial number</FormLabel>
                          <FormControl><Input {...field} data-testid="input-manual-serial" /></FormControl>
                        </>
                      ) : selectedItemData ? (
                        <p className="text-sm" role="status">
                          {field.value && <>Serial: {field.value} · </>}
                          {selectedItemData.availableQuantity > 0 && <>{selectedItemData.availableQuantity} in stock · </>}
                          {selectedItemData.namaItem || selectedItemData.kodeItem}
                        </p>
                      ) : null}
                      <FormMessage />
                    </FormItem>
                  )}
                />
                {/* Search Results */}
                {itemSearchResults.length > 1 && (
                  <div className="mt-4 space-y-2">
                    <FormLabel>Select Item from Search Results</FormLabel>
                    <div className="max-h-48 overflow-y-auto border rounded-md p-2 space-y-1">
                      {itemSearchResults.map((item) => (
                        <div
                          key={item.serialNumber || item.kodeItem}
                          className="p-2 hover:bg-accent rounded cursor-pointer"
                          onClick={() => selectItem(item)}
                        >
                          <div className="font-medium">{item.kodeItem} - {item.namaItem} · {item.serialNumber} · {item.availableQuantity} in stock</div>
                          <div className="text-sm text-muted-foreground">
                            {item.kelompok && `Kelompok: ${item.kelompok}`}
                            {item.family && ` | Family: ${item.family}`}
                            {` | Price: Rp ${item.normalPrice.toLocaleString()}`}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Item Details - Always visible for manual entry */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <FormField
                control={form.control}
                name="kodeItem"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Item Code</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        readOnly={searchMode !== 'manual' && !!selectedItemData}
                        className={searchMode !== 'manual' && selectedItemData ? "bg-gray-50 dark:bg-gray-800" : ""}
                        data-testid="input-item-code"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="namaItem"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Item Name</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        readOnly={searchMode !== 'manual' && !!selectedItemData}
                        className={searchMode !== 'manual' && selectedItemData ? "bg-gray-50 dark:bg-gray-800" : ""}
                        data-testid="input-item-name"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {/* Additional item info if available */}
            {selectedItemData && (selectedItemData.kelompok || selectedItemData.family) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {selectedItemData.kelompok && (
                  <div>
                    <FormLabel>Kelompok</FormLabel>
                    <Input
                      value={selectedItemData.kelompok}
                      readOnly
                      className="bg-gray-50 dark:bg-gray-800"
                    />
                  </div>
                )}
                {selectedItemData.family && (
                  <div>
                    <FormLabel>Family</FormLabel>
                    <Input
                      value={selectedItemData.family}
                      readOnly
                      className="bg-gray-50 dark:bg-gray-800"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Quantity and Price */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <FormField
                control={form.control}
                name="quantity"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Quantity</FormLabel>
                    {availableQuantities.length > 0 ? (
                      <Select onValueChange={handleQuantityChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger data-testid="select-quantity">
                            <SelectValue placeholder="Select quantity" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {availableQuantities.map((qty) => (
                            <SelectItem key={qty} value={qty.toString()}>
                              {qty}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <FormControl>
                        <Input 
                          type="number" 
                          {...field} 
                          min="1"
                          max={selectedItemData?.availableQuantity || undefined}
                          onChange={(e) => handleQuantityChange(e.target.value)}
                          data-testid="input-quantity" 
                        />
                      </FormControl>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="normalPrice"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Normal Price (per unit)</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        {...field}
                        readOnly={!!selectedItemData?.normalPrice}
                        className={selectedItemData?.normalPrice ? "bg-gray-50 dark:bg-gray-800" : ""}
                        step="0.01"
                        onChange={(e) => {
                          field.onChange(e);
                          calculateFinalPrice(form.getValues('quantity'), Number(e.target.value), form.getValues('discountType') || '');
                        }}
                        data-testid="input-normal-price"
                      />
                    </FormControl>
                    {selectedItemData && !selectedItemData.normalPrice && (
                      <p className="text-xs text-muted-foreground">No list price found. Enter the unit price in rupiah.</p>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="finalPrice"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Final Price (total)</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        {...field}
                        readOnly
                        className="bg-gray-50 dark:bg-gray-800 font-semibold"
                        step="0.01"
                        data-testid="input-final-price"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {/* Discount Selection - visible when item is selected or in manual mode */}
            {(selectedItemData || searchMode === 'manual') && (
              <FormField
                control={form.control}
                name="discountType"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Discount</FormLabel>
                    <Select onValueChange={handleDiscountChange} value={field.value || "none"}>
                      <FormControl>
                        <SelectTrigger data-testid="select-discount">
                          <SelectValue placeholder="No discount" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="none">No discount</SelectItem>
                        {applicableDiscounts.map((discount) => (
                          <SelectItem key={discount.discountId} value={discount.discountId.toString()}>
                            {discount.discountName || 'Discount'}
                            {discount.discountType === 'percentage' && discount.discountAmount ? 
                              ` - ${discount.discountAmount}%` : 
                              discount.discountType === 'amount' && discount.discountAmount ? 
                                ` - Rp ${parseFloat(discount.discountAmount).toLocaleString()}` : 
                                ''}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {applicableDiscounts.length === 0 && (
                      <p className="text-xs text-gray-400">No discounts assigned to this store. Assign discounts in Store Configuration.</p>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            {/* Payment Method */}
            <FormField
              control={form.control}
              name="paymentMethod"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Payment Method</FormLabel>
                  {storeConfig?.storeType && storeConfig.storeType.toLowerCase() !== 'independent' && (
                    <p className="text-xs text-blue-600 dark:text-blue-400">
                      Dept. Store: {storeConfig.storeType}
                    </p>
                  )}
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger data-testid="select-payment-method">
                        <SelectValue placeholder="Select payment method" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="Cash">Cash</SelectItem>
                      {Array.isArray(storePaymentMethods) && storePaymentMethods.map((method: any) => (
                        <SelectItem key={method.storeEdcId} value={method.merchantName || `Method-${method.storeEdcId}`}>
                          {method.merchantName} - {method.edcType || 'EDC'}{method.edcKey ? ` [${method.edcKey}]` : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {storePaymentMethods.length === 0 && (
                    <p className="text-xs text-gray-400">Cash is available. Add electronic payment methods in Store Configuration.</p>
                  )}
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
                  <FormLabel>Notes (Optional)</FormLabel>
                  <FormControl>
                    <Textarea
                      placeholder="Add any additional notes..."
                      className="min-h-[80px]"
                      {...field}
                      data-testid="textarea-notes"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Action Buttons */}
            <div className="flex justify-end gap-4">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                disabled={saveSaleMutation.isPending}
                data-testid="button-cancel"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saveSaleMutation.isPending || isSearching || !currentItem}
                data-testid="button-submit"
              >
                {saveSaleMutation.isPending ? (
                  <>
                    <i className="fas fa-spinner fa-spin mr-2"></i>
                    Recording...
                  </>
                ) : (
                  editingSale ? 'Update Sale' : 'Record Sale'
                )}
              </Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}