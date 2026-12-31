import { useState, useCallback } from "react";
import { useStoreAuth } from "@/hooks/useStoreAuth";
import { useSidebar } from "@/hooks/useSidebar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Sidebar } from "@/components/sidebar";
import { Upload, Plus, Pencil, Trash2, Store } from "lucide-react";
import { cn } from "@/lib/utils";
import { StoreConfigurationContent } from "@/pages/store-configuration";
import { PositionConfigContent } from "@/components/position-config";
import { StaffManagementContent } from "@/components/staff-management";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export default function AdminSettings() {
  const { user } = useStoreAuth();
  const { isExpanded } = useSidebar();
  const { toast } = useToast();
  
  const [activeTab, setActiveTab] = useState('storeConfig');
  const [bulkUploadFile, setBulkUploadFile] = useState<File | null>(null);
  const [bulkUploadProgress, setBulkUploadProgress] = useState<{ 
    uploading: boolean; 
    results: { processed: number; created: number; errors: any[] } | null 
  }>({ uploading: false, results: null });
  const [showTypeModal, setShowTypeModal] = useState(false);
  const [editingType, setEditingType] = useState<{ id: number; typeName: string; margin: string } | null>(null);
  const [newTypeName, setNewTypeName] = useState('');
  const [newTypeMargin, setNewTypeMargin] = useState('0');

  const { data: deptStoreTypes, isLoading: typesLoading } = useQuery<Array<{ id: number; typeName: string; margin: string }>>({
    queryKey: ['/api/store-types'],
  });

  const createTypeMutation = useMutation({
    mutationFn: async (data: { typeName: string; margin: string }) => {
      const res = await apiRequest('POST', '/api/store-types', data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/store-types'] });
      setShowTypeModal(false);
      setNewTypeName('');
      setNewTypeMargin('0');
      toast({ title: "Department store type created" });
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const updateTypeMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: { typeName: string; margin: string } }) => {
      const res = await apiRequest('PATCH', `/api/store-types/${id}`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/store-types'] });
      setEditingType(null);
      setShowTypeModal(false);
      setNewTypeName('');
      setNewTypeMargin('0');
      toast({ title: "Department store type updated" });
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const deleteTypeMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest('DELETE', `/api/store-types/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/store-types'] });
      toast({ title: "Department store type deleted" });
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const [showSignerModal, setShowSignerModal] = useState(false);
  const [signerMode, setSignerMode] = useState<'position' | 'individual'>('position');
  const [signerPosition, setSignerPosition] = useState('');
  const [signerNik, setSignerNik] = useState('');

  const { data: companySigners, isLoading: signersLoading } = useQuery<any[]>({
    queryKey: ['/api/company-signers'],
  });

  const { data: allPositions } = useQuery<any[]>({
    queryKey: ['/api/positions'],
  });

  const { data: allStaff } = useQuery<any[]>({
    queryKey: ['/api/staff'],
  });

  const createSignerMutation = useMutation({
    mutationFn: async (data: { nik?: string; positionName?: string }) => {
      const res = await apiRequest('POST', '/api/company-signers', data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/company-signers'] });
      setShowSignerModal(false);
      setSignerPosition('');
      setSignerNik('');
      toast({ title: "Company signer added" });
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const deleteSignerMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest('DELETE', `/api/company-signers/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/company-signers'] });
      toast({ title: "Company signer removed" });
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const handleTabChange = useCallback((newTab: string) => {
    setActiveTab(newTab);
  }, []);

  const handleBulkFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setBulkUploadFile(file);
      setBulkUploadProgress({ uploading: false, results: null });
    }
  };

  const processBulkUpload = async () => {
    if (!bulkUploadFile) return;

    setBulkUploadProgress({ uploading: true, results: null });

    try {
      const text = await bulkUploadFile.text();
      const lines = text.split('\n').filter(line => line.trim());
      
      if (lines.length < 2) {
        throw new Error('File must contain at least header and one data row');
      }

      const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
      const requiredHeaders = ['kodegudang', 'kodeitem', 'qty'];
      
      for (const required of requiredHeaders) {
        if (!headers.includes(required)) {
          throw new Error(`Missing required column: ${required}`);
        }
      }

      const stockData = [];
      for (let i = 1; i < lines.length; i++) {
        const values = lines[i].split(',').map(v => v.trim());
        if (values.length === 0 || !values[0]) continue;

        const record: any = {};
        headers.forEach((header, index) => {
          record[header] = values[index] || '';
        });

        stockData.push({
          kodeGudang: record.kodegudang,
          kodeItem: record.kodeitem,
          namaItem: record.namaitem || record.kodeitem,
          qty: parseInt(record.qty) || 0,
          sn: record.sn || null
        });
      }

      const response = await apiRequest('POST', '/api/admin/bulk-stock-upload', { stockData });
      const data = await response.json();
      
      setBulkUploadProgress({ 
        uploading: false, 
        results: data.results 
      });

      toast({
        title: "Success",
        description: data.message || "Bulk stock upload completed",
      });

      setBulkUploadFile(null);
      const fileInput = document.getElementById('bulk-upload-file') as HTMLInputElement;
      if (fileInput) fileInput.value = '';

    } catch (error) {
      console.error('Bulk upload error:', error);
      setBulkUploadProgress({ uploading: false, results: null });
      
      toast({
        title: "Upload Failed",
        description: error instanceof Error ? error.message : "Failed to process bulk upload",
        variant: "destructive",
      });
    }
  };

  if (!user) {
    return <div>Please log in to access admin settings.</div>;
  }

  return (
    <div className="flex h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100 dark:from-gray-900 dark:via-blue-900 dark:to-indigo-950">
      <Sidebar />
      
      <div className={cn("flex-1 flex flex-col overflow-hidden transition-all duration-300 ease-in-out", isExpanded ? "ml-64" : "ml-16")}>
        <div className="flex-1 overflow-y-auto p-8">
          <div className="max-w-7xl mx-auto">
            <div className="mb-8">
              <h1 className="text-3xl font-bold text-gray-900 dark:text-white">
                Admin Settings
              </h1>
              <p className="text-gray-600 dark:text-gray-400 mt-2">
                Manage system settings, master data, and user permissions
              </p>
            </div>

            <Tabs value={activeTab} onValueChange={handleTabChange}>
              <TabsList className="grid w-full grid-cols-6 bg-white/10 dark:bg-black/10 backdrop-blur-xl border-white/20 dark:border-gray-800/50">
                <TabsTrigger value="storeConfig" data-testid="tab-store-config">Stores</TabsTrigger>
                <TabsTrigger value="deptTypes" data-testid="tab-dept-types">Dept. Store Types</TabsTrigger>
                <TabsTrigger value="companySigners" data-testid="tab-company-signers">Company Signers</TabsTrigger>
                <TabsTrigger value="positions" data-testid="tab-positions">Positions</TabsTrigger>
                <TabsTrigger value="staff" data-testid="tab-staff">Staff</TabsTrigger>
                <TabsTrigger value="bulk-upload" data-testid="tab-bulk-upload">Bulk Upload</TabsTrigger>
              </TabsList>

              <TabsContent value="storeConfig" className="mt-6">
                {activeTab === 'storeConfig' && <StoreConfigurationContent />}
              </TabsContent>

              <TabsContent value="deptTypes" className="mt-6">
                {activeTab === 'deptTypes' && (
                  <Card className="bg-white/80 dark:bg-gray-900/80 backdrop-blur-xl border-white/20 dark:border-gray-800/50">
                    <CardHeader>
                      <div className="flex items-center justify-between">
                        <div>
                          <CardTitle className="flex items-center gap-2 text-gray-900 dark:text-white">
                            <Store className="w-5 h-5" />
                            Department Store Types
                          </CardTitle>
                          <p className="text-gray-600 dark:text-gray-400 text-sm mt-1">
                            Manage department store brands used across store configuration and receivables
                          </p>
                        </div>
                        <Button onClick={() => { setEditingType(null); setNewTypeName(''); setNewTypeMargin('0'); setShowTypeModal(true); }}>
                          <Plus className="w-4 h-4 mr-2" />
                          Add Type
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent>
                      {typesLoading ? (
                        <p className="text-gray-500 text-center py-8">Loading...</p>
                      ) : !deptStoreTypes?.length ? (
                        <p className="text-gray-500 text-center py-8">No department store types configured. Add one to get started.</p>
                      ) : (
                        <div className="space-y-2">
                          {deptStoreTypes.map(type => (
                            <div key={type.id} className="flex items-center justify-between p-4 bg-gray-50 dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700">
                              <div>
                                <p className="font-medium text-gray-900 dark:text-white">{type.typeName}</p>
                                <p className="text-sm text-gray-500 dark:text-gray-400">Margin: {type.margin}%</p>
                              </div>
                              <div className="flex items-center gap-2">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setEditingType(type);
                                    setNewTypeName(type.typeName);
                                    setNewTypeMargin(type.margin || '0');
                                    setShowTypeModal(true);
                                  }}
                                >
                                  <Pencil className="w-4 h-4" />
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/20"
                                  onClick={() => {
                                    if (confirm(`Delete "${type.typeName}"? Stores using this type will keep their current assignment.`)) {
                                      deleteTypeMutation.mutate(type.id);
                                    }
                                  }}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                )}
                <Dialog open={showTypeModal} onOpenChange={setShowTypeModal}>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>{editingType ? 'Edit Department Store Type' : 'Add Department Store Type'}</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4 pt-2">
                      <div>
                        <Label>Type Name</Label>
                        <Input
                          value={newTypeName}
                          onChange={(e) => setNewTypeName(e.target.value)}
                          placeholder="e.g. Yogya, MDS, Transmart..."
                        />
                      </div>
                      <div>
                        <Label>Default Margin (%)</Label>
                        <Input
                          type="number"
                          value={newTypeMargin}
                          onChange={(e) => setNewTypeMargin(e.target.value)}
                          placeholder="0"
                          step="0.01"
                          min="0"
                        />
                        <p className="text-xs text-gray-400 mt-1">Default margin deduction percentage for this department store type</p>
                      </div>
                      <div className="flex justify-end gap-2 pt-2">
                        <Button variant="outline" onClick={() => setShowTypeModal(false)}>Cancel</Button>
                        <Button
                          disabled={!newTypeName.trim() || createTypeMutation.isPending || updateTypeMutation.isPending}
                          onClick={() => {
                            if (editingType) {
                              updateTypeMutation.mutate({ id: editingType.id, data: { typeName: newTypeName.trim(), margin: newTypeMargin } });
                            } else {
                              createTypeMutation.mutate({ typeName: newTypeName.trim(), margin: newTypeMargin });
                            }
                          }}
                        >
                          {(createTypeMutation.isPending || updateTypeMutation.isPending) ? 'Saving...' : editingType ? 'Update' : 'Create'}
                        </Button>
                      </div>
                    </div>
                  </DialogContent>
                </Dialog>
              </TabsContent>

              <TabsContent value="companySigners" className="mt-6">
                {activeTab === 'companySigners' && (
                  <Card className="bg-white/80 dark:bg-gray-900/80 backdrop-blur-xl border-white/20 dark:border-gray-800/50">
                    <CardHeader>
                      <div className="flex items-center justify-between">
                        <div>
                          <CardTitle className="flex items-center gap-2 text-gray-900 dark:text-white">
                            <Store className="w-5 h-5" />
                            Company Signers
                          </CardTitle>
                          <p className="text-gray-600 dark:text-gray-400 text-sm mt-1">
                            People authorized to sign documents on behalf of PT. Rancang Indah Sentosa. Add by position (all staff with that role) or by individual staff member.
                          </p>
                        </div>
                        <Button onClick={() => { setSignerMode('position'); setSignerPosition(''); setSignerNik(''); setShowSignerModal(true); }}>
                          <Plus className="w-4 h-4 mr-2" />
                          Add Signer
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent>
                      {signersLoading ? (
                        <p className="text-gray-500 text-center py-8">Loading...</p>
                      ) : !companySigners?.length ? (
                        <p className="text-gray-500 text-center py-8">No company signers configured. Add positions or individual staff who can sign for the company.</p>
                      ) : (
                        <div className="space-y-2">
                          {companySigners.map((signer: any) => (
                            <div key={signer.id} className="flex items-center justify-between p-4 bg-gray-50 dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700">
                              <div>
                                {signer.positionName ? (
                                  <>
                                    <p className="font-medium text-gray-900 dark:text-white">{signer.positionName}</p>
                                    <p className="text-sm text-gray-500 dark:text-gray-400">By Position — all staff with this role can sign</p>
                                  </>
                                ) : (
                                  <>
                                    <p className="font-medium text-gray-900 dark:text-white">{signer.staffName || signer.nik}</p>
                                    <p className="text-sm text-gray-500 dark:text-gray-400">Individual — NIK: {signer.nik}</p>
                                  </>
                                )}
                              </div>
                              <Button
                                variant="outline"
                                size="sm"
                                className="text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/20"
                                onClick={() => {
                                  if (confirm('Remove this company signer?')) {
                                    deleteSignerMutation.mutate(signer.id);
                                  }
                                }}
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </div>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                )}
                <Dialog open={showSignerModal} onOpenChange={setShowSignerModal}>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Add Company Signer</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4 pt-2">
                      <div className="flex gap-2">
                        <Button
                          variant={signerMode === 'position' ? 'default' : 'outline'}
                          size="sm"
                          onClick={() => setSignerMode('position')}
                        >
                          By Position
                        </Button>
                        <Button
                          variant={signerMode === 'individual' ? 'default' : 'outline'}
                          size="sm"
                          onClick={() => setSignerMode('individual')}
                        >
                          Individual Staff
                        </Button>
                      </div>
                      {signerMode === 'position' ? (
                        <div>
                          <Label>Position / Role</Label>
                          <select
                            className="w-full mt-1 border rounded-md p-2 bg-white dark:bg-gray-800 dark:border-gray-700"
                            value={signerPosition}
                            onChange={(e) => setSignerPosition(e.target.value)}
                          >
                            <option value="">Select a position...</option>
                            {allPositions?.map((pos: any) => (
                              <option key={pos.positionId} value={pos.positionName}>{pos.positionName}</option>
                            ))}
                          </select>
                          <p className="text-xs text-gray-400 mt-1">All active staff with this position will be able to sign</p>
                        </div>
                      ) : (
                        <div>
                          <Label>Staff Member</Label>
                          <select
                            className="w-full mt-1 border rounded-md p-2 bg-white dark:bg-gray-800 dark:border-gray-700"
                            value={signerNik}
                            onChange={(e) => setSignerNik(e.target.value)}
                          >
                            <option value="">Select staff...</option>
                            {(allStaff as any[])?.filter((s: any) => s.isActive).map((s: any) => (
                              <option key={s.nik} value={s.nik}>{s.namaLengkap} ({s.jabatan})</option>
                            ))}
                          </select>
                          <p className="text-xs text-gray-400 mt-1">This specific person will be able to sign</p>
                        </div>
                      )}
                      <div className="flex justify-end gap-2 pt-2">
                        <Button variant="outline" onClick={() => setShowSignerModal(false)}>Cancel</Button>
                        <Button
                          disabled={
                            createSignerMutation.isPending ||
                            (signerMode === 'position' && !signerPosition) ||
                            (signerMode === 'individual' && !signerNik)
                          }
                          onClick={() => {
                            if (signerMode === 'position') {
                              createSignerMutation.mutate({ positionName: signerPosition });
                            } else {
                              createSignerMutation.mutate({ nik: signerNik });
                            }
                          }}
                        >
                          {createSignerMutation.isPending ? 'Adding...' : 'Add Signer'}
                        </Button>
                      </div>
                    </div>
                  </DialogContent>
                </Dialog>
              </TabsContent>

              <TabsContent value="positions" className="mt-6">
                {activeTab === 'positions' && <PositionConfigContent />}
              </TabsContent>

              <TabsContent value="staff" className="mt-6">
                {activeTab === 'staff' && <StaffManagementContent />}
              </TabsContent>
              
              <TabsContent value="bulk-upload" className="mt-6">
                {activeTab === 'bulk-upload' && (
                  <Card className="bg-white/80 dark:bg-gray-900/80 backdrop-blur-xl border-white/20 dark:border-gray-800/50">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-gray-900 dark:text-white">
                        <Upload className="w-5 h-5" />
                        Bulk Stock Upload
                      </CardTitle>
                      <p className="text-gray-600 dark:text-gray-400">
                        Upload stock data for all stores at once. This creates transfer orders from a system store to populate initial inventory.
                      </p>
                    </CardHeader>
                    <CardContent className="space-y-6">
                      <div className="bg-blue-50 dark:bg-blue-900/20 rounded-lg p-4">
                        <h4 className="font-medium text-blue-800 dark:text-blue-200 mb-2">
                          Required File Format (CSV)
                        </h4>
                        <div className="text-sm text-blue-700 dark:text-blue-300 space-y-2">
                          <p><strong>Required Columns:</strong></p>
                          <ul className="list-disc list-inside space-y-1 ml-4">
                            <li><strong>kodeGudang:</strong> Store code (must exist in system)</li>
                            <li><strong>kodeItem:</strong> Item code</li>
                            <li><strong>namaItem:</strong> Item name (optional)</li>
                            <li><strong>qty:</strong> Quantity (must be greater than 0)</li>
                            <li><strong>sn:</strong> Serial number (optional)</li>
                          </ul>
                          <p className="mt-3"><strong>Example:</strong></p>
                          <div className="bg-white dark:bg-gray-800 rounded p-2 font-mono text-xs">
                            kodeGudang,kodeItem,namaItem,qty,sn<br/>
                            B-CGI,ITEM001,Sample Item 1,10,SN001<br/>
                            B-CGI,ITEM002,Sample Item 2,5,<br/>
                            B-C.SC,ITEM001,Sample Item 1,15,SN002
                          </div>
                        </div>
                      </div>

                      <div className="space-y-4">
                        <div>
                          <Label htmlFor="bulk-upload-file">Upload Stock File</Label>
                          <Input
                            id="bulk-upload-file"
                            type="file"
                            accept=".csv,.xlsx,.xls"
                            onChange={handleBulkFileChange}
                            disabled={bulkUploadProgress.uploading}
                            data-testid="input-bulk-upload-file"
                          />
                        </div>

                        {bulkUploadFile && (
                          <div className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-800 rounded">
                            <span className="text-sm text-gray-600 dark:text-gray-400">
                              {bulkUploadFile.name} ({(bulkUploadFile.size / 1024).toFixed(1)} KB)
                            </span>
                            <Button
                              size="sm"
                              onClick={processBulkUpload}
                              disabled={bulkUploadProgress.uploading}
                              data-testid="button-process-upload"
                            >
                              {bulkUploadProgress.uploading ? 'Processing...' : 'Process Upload'}
                            </Button>
                          </div>
                        )}
                      </div>

                      {bulkUploadProgress.results && (
                        <div className="space-y-4">
                          <div className={`p-4 rounded-lg ${
                            bulkUploadProgress.results.errors.length === 0 
                              ? 'bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800'
                              : 'bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-800'
                          }`}>
                            <h4 className="font-medium mb-2">Upload Results</h4>
                            <div className="text-sm space-y-1">
                              <p>Processed: {bulkUploadProgress.results.processed} records</p>
                              <p>Created: {bulkUploadProgress.results.created} transfer orders</p>
                              {bulkUploadProgress.results.errors.length > 0 && (
                                <p className="text-red-600 dark:text-red-400">
                                  Errors: {bulkUploadProgress.results.errors.length}
                                </p>
                              )}
                            </div>
                          </div>

                          {bulkUploadProgress.results.errors.length > 0 && (
                            <div className="bg-red-50 dark:bg-red-900/20 rounded-lg p-4 border border-red-200 dark:border-red-800">
                              <h4 className="font-medium text-red-800 dark:text-red-200 mb-2">Errors</h4>
                              <div className="text-sm text-red-700 dark:text-red-300 space-y-1 max-h-40 overflow-y-auto">
                                {bulkUploadProgress.results.errors.map((error: any, index: number) => (
                                  <p key={index}>Row {error.row}: {error.error}</p>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      <div className="bg-amber-50 dark:bg-amber-900/20 rounded-lg p-4 border border-amber-200 dark:border-amber-800">
                        <h4 className="font-medium text-amber-800 dark:text-amber-200 mb-2">Important Notes</h4>
                        <div className="text-sm text-amber-700 dark:text-amber-300 space-y-1">
                          <p>This action creates transfer orders from a SYSTEM store to populate initial inventory</p>
                          <p>Make sure all store codes in your file exist in the system</p>
                          <p>This is typically used for initial stock setup or bulk inventory adjustments</p>
                          <p>Review the transfer orders in the Transfers page after upload</p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                )}
              </TabsContent>
            </Tabs>
          </div>
        </div>
      </div>
    </div>
  );
}
