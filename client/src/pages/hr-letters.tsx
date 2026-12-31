import { useState, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useStoreAuth } from "@/hooks/useStoreAuth";
import { useSidebar } from "@/hooks/useSidebar";
import { Sidebar } from "@/components/sidebar";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { Skeleton } from "@/components/ui/skeleton";
import { SignaturePad } from "@/components/signature-pad";
import { PenTool, Trash2, AlertTriangle } from "lucide-react";
import { openPrintWindow } from "@/lib/printWindow";

const HR_LETTER_PRINT_STYLES = `
  body { font-family: 'Times New Roman', serif; margin: 40px; color: #000; }
  table { border-collapse: collapse; }
  td { padding: 2px 0; }
  .text-center { text-align: center; }
  .font-bold { font-weight: bold; }
  .font-medium { font-weight: 500; }
  .uppercase { text-transform: uppercase; }
  .underline { text-decoration: underline; }
  .border-b-2 { border-bottom: 2px solid #000; padding-bottom: 16px; }
  .border-t { border-top: 1px solid #000; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; }
  .h-20 { height: 80px; display: flex; align-items: center; justify-content: center; }
  img { max-height: 64px; object-fit: contain; }
  .mt-4 { margin-top: 16px; }
  .pt-2 { padding-top: 8px; }
  .ml-4 { margin-left: 16px; }
  .text-xs { font-size: 11px; }
  .text-sm { font-size: 13px; }
  .ack-box { margin-top: 16px; padding: 12px; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 4px; text-align: center; font-size: 11px; color: #15803d; }
  @media print { body { margin: 20mm; } }
`;

const LETTER_TYPES = [
  { value: "surat_tugas_spg", label: "Surat Tugas SPG" },
  { value: "surat_tugas_screening", label: "Surat Tugas Screening" },
  { value: "surat_izin_cuti", label: "Surat Izin Cuti" },
  { value: "surat_izin_terlambat", label: "Surat Izin Terlambat" },
  { value: "surat_keterangan_karyawan", label: "Surat Keterangan Karyawan" },
  { value: "surat_pembukaan_rekening", label: "Surat Pembukaan Rekening SPG" },
  { value: "surat_pengajuan_seragam", label: "Surat Pengajuan Seragam" },
  { value: "surat_tugas_spv", label: "Surat Tugas SPV" },
  { value: "surat_vaklaring", label: "Surat Vaklaring (Keterangan Kerja)" },
  { value: "surat_matikan_nametag", label: "Surat Matikan Nametag" },
  { value: "surat_phk", label: "Surat Pemutusan Hubungan Kerja (PHK)" },
  { value: "surat_peringatan_1", label: "Surat Peringatan Pertama (SP-1)" },
  { value: "surat_peringatan_2", label: "Surat Peringatan Kedua (SP-2)" },
  { value: "surat_peringatan_3", label: "Surat Peringatan Ketiga (SP-3)" },
  { value: "surat_tugas_perbantuan", label: "Surat Tugas Perbantuan" },
  { value: "izin_bawa_hp", label: "Izin Bawa HP" },
  { value: "retur_ke_supplier", label: "Retur ke Supplier" },
];

const POSITION_OPTIONS = [
  "SPG",
  "Sales Manager",
  "Koordinator",
  "Supervisor",
  "Finance",
  "Stockist",
];

const LETTER_TYPE_MAP: Record<string, string> = {};
LETTER_TYPES.forEach(t => { LETTER_TYPE_MAP[t.value] = t.label; });

function getStatusBadge(status: string) {
  switch (status) {
    case "draft":
      return <Badge variant="secondary">Draft</Badge>;
    case "issued":
      return <Badge variant="default" className="bg-blue-600">Issued</Badge>;
    case "acknowledged":
      return <Badge variant="default" className="bg-green-600">Acknowledged</Badge>;
    default:
      return <Badge variant="outline">{status}</Badge>;
  }
}

interface LetterFormData {
  letterType: string;
  brand: string;
  subject: string;
  body: string;
  effectiveDate: string;
  endDate: string;
  reason: string;
}

const initialFormData: LetterFormData = {
  letterType: "",
  brand: "RISE BED ACCESSORIES",
  subject: "",
  body: "",
  effectiveDate: "",
  endDate: "",
  reason: "",
};

export default function HrLetters() {
  const { user, hasPermission } = useStoreAuth();
  const { isExpanded } = useSidebar();
  const { toast } = useToast();
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [showDetailDialog, setShowDetailDialog] = useState(false);
  const [selectedLetter, setSelectedLetter] = useState<any>(null);
  const [filterType, setFilterType] = useState<string>("all");
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [formData, setFormData] = useState<LetterFormData>(initialFormData);
  const [editMode, setEditMode] = useState(false);
  const [editFormData, setEditFormData] = useState<any>(null);

  const [selectedPosition, setSelectedPosition] = useState<string>("");
  const [selectedRecipients, setSelectedRecipients] = useState<string[]>([]);
  const [showSignatureDialog, setShowSignatureDialog] = useState(false);
  const [signatureAction, setSignatureAction] = useState<"issue" | "acknowledge" | null>(null);
  const [showManageSignature, setShowManageSignature] = useState(false);

  const canCreate = hasPermission("hr_letters:create");

  const lettersQueryKey = filterType !== "all" || filterStatus !== "all"
    ? `/api/hr-letters?${new URLSearchParams(
        Object.entries({ type: filterType !== "all" ? filterType : "", status: filterStatus !== "all" ? filterStatus : "" }).filter(([, v]) => v)
      ).toString()}`
    : "/api/hr-letters";

  const { data: letters = [], isLoading } = useQuery<any[]>({
    queryKey: [lettersQueryKey],
  });

  const { data: staffList = [] } = useQuery<any[]>({
    queryKey: ["/api/hr-letters-staff"],
    enabled: canCreate,
  });

  const userNik = user?.sub || "";
  const { data: signatureData } = useQuery<{ signature: string | null }>({
    queryKey: ["/api/staff", userNik, "signature"],
    queryFn: async () => {
      const token = localStorage.getItem("accessToken");
      const res = await fetch(`/api/staff/${userNik}/signature`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error("Failed to fetch signature");
      return res.json();
    },
    enabled: !!userNik,
  });
  const savedSignature = signatureData?.signature || null;

  const saveSignatureMutation = useMutation({
    mutationFn: async (signatureImage: string) => {
      const res = await apiRequest("PUT", `/api/staff/${userNik}/signature`, { signatureImage });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/staff", userNik, "signature"] });
      toast({ title: "Signature saved to your profile" });
    },
    onError: (error: any) => {
      toast({ title: "Error saving signature", description: error.message, variant: "destructive" });
    },
  });

  const deleteSignatureMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("DELETE", `/api/staff/${userNik}/signature`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/staff", userNik, "signature"] });
      toast({ title: "Signature removed from your profile" });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const staffForPosition = useMemo(() => {
    if (!selectedPosition) return [];
    return staffList.filter((s: any) => {
      const staffPos = (s.jabatan || "").toLowerCase();
      const selected = selectedPosition.toLowerCase();
      return staffPos === selected || staffPos.includes(selected);
    });
  }, [staffList, selectedPosition]);

  const createMutation = useMutation({
    mutationFn: async (data: any) => {
      const res = await apiRequest("POST", "/api/hr-letters/batch", data);
      return res.json();
    },
    onSuccess: (result: any) => {
      queryClient.invalidateQueries({ predicate: (query) => (query.queryKey[0] as string)?.startsWith?.("/api/hr-letters") });
      setShowCreateDialog(false);
      setFormData(initialFormData);
      setSelectedRecipients([]);
      setSelectedPosition("");
      const count = result.created || 1;
      toast({ title: `${count} letter${count > 1 ? 's' : ''} created successfully` });
    },
    onError: (error: any) => {
      toast({ title: "Error creating letter(s)", description: error.message, variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: any }) => {
      const res = await apiRequest("PATCH", `/api/hr-letters/${id}`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ predicate: (query) => (query.queryKey[0] as string)?.startsWith?.("/api/hr-letters") });
      setShowDetailDialog(false);
      setEditMode(false);
      toast({ title: "Letter updated successfully" });
    },
    onError: (error: any) => {
      toast({ title: "Error updating letter", description: error.message, variant: "destructive" });
    },
  });

  const issueMutation = useMutation({
    mutationFn: async ({ id, issuerSignature }: { id: number; issuerSignature: string }) => {
      const res = await apiRequest("PATCH", `/api/hr-letters/${id}/issue`, { issuerSignature });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ predicate: (query) => (query.queryKey[0] as string)?.startsWith?.("/api/hr-letters") });
      setShowDetailDialog(false);
      setShowSignatureDialog(false);
      setSignatureAction(null);
      toast({ title: "Letter issued successfully" });
    },
    onError: (error: any) => {
      toast({ title: "Error issuing letter", description: error.message, variant: "destructive" });
    },
  });

  const acknowledgeMutation = useMutation({
    mutationFn: async ({ id, recipientSignature }: { id: number; recipientSignature: string }) => {
      const res = await apiRequest("PATCH", `/api/hr-letters/${id}/acknowledge`, { recipientSignature });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ predicate: (query) => (query.queryKey[0] as string)?.startsWith?.("/api/hr-letters") });
      setShowDetailDialog(false);
      setShowSignatureDialog(false);
      setSignatureAction(null);
      toast({ title: "Letter acknowledged" });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/hr-letters/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ predicate: (query) => (query.queryKey[0] as string)?.startsWith?.("/api/hr-letters") });
      setShowDetailDialog(false);
      toast({ title: "Letter deleted" });
    },
    onError: (error: any) => {
      toast({ title: "Error deleting letter", description: error.message, variant: "destructive" });
    },
  });

  const toggleRecipient = (nik: string) => {
    setSelectedRecipients(prev =>
      prev.includes(nik) ? prev.filter(n => n !== nik) : [...prev, nik]
    );
  };

  const toggleSelectAll = () => {
    const allNiks = staffForPosition.map((s: any) => s.nik);
    const allSelected = allNiks.length > 0 && allNiks.every(n => selectedRecipients.includes(n));
    if (allSelected) {
      const nikSet = new Set(allNiks);
      setSelectedRecipients(prev => prev.filter(n => !nikSet.has(n)));
    } else {
      setSelectedRecipients(prev => {
        const existing = new Set(prev);
        allNiks.forEach(n => existing.add(n));
        return Array.from(existing);
      });
    }
  };

  const removeRecipient = (nik: string) => {
    setSelectedRecipients(prev => prev.filter(n => n !== nik));
  };

  const handleCreate = () => {
    if (!formData.letterType) {
      toast({ title: "Please select a letter type", variant: "destructive" });
      return;
    }
    if (selectedRecipients.length === 0) {
      toast({ title: "Please select at least one recipient", variant: "destructive" });
      return;
    }

    const recipients = selectedRecipients.map(nik => {
      const s = staffList.find((st: any) => st.nik === nik);
      return {
        recipientNik: nik,
        recipientName: s?.namaLengkap || "",
        recipientPosition: s?.jabatan || "",
        recipientCounter: s?.kodeGudang || "",
      };
    });

    createMutation.mutate({
      ...formData,
      recipients,
    });
  };

  const openCreateDialog = () => {
    setFormData(initialFormData);
    setSelectedRecipients([]);
    setSelectedPosition("");
    setShowCreateDialog(true);
  };

  const openDetail = (letter: any) => {
    setSelectedLetter(letter);
    setEditMode(false);
    setEditFormData({
      letterNumber: letter.letterNumber || "",
      letterType: letter.letterType || "",
      recipientNik: letter.recipientNik || "",
      recipientName: letter.recipientName || "",
      recipientPosition: letter.recipientPosition || "",
      recipientCounter: letter.recipientCounter || "",
      brand: letter.brand || "RISE BED ACCESSORIES",
      subject: letter.subject || "",
      body: letter.body || "",
      effectiveDate: letter.effectiveDate || "",
      endDate: letter.endDate || "",
      reason: letter.reason || "",
    });
    setShowDetailDialog(true);
  };

  const filteredLetters = letters.filter((letter: any) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      (letter.recipientName || "").toLowerCase().includes(q) ||
      (letter.letterNumber || "").toLowerCase().includes(q) ||
      (letter.recipientNik || "").toLowerCase().includes(q) ||
      (letter.recipientPosition || "").toLowerCase().includes(q) ||
      (LETTER_TYPE_MAP[letter.letterType] || "").toLowerCase().includes(q)
    );
  });

  const needsDateFields = (type: string) => {
    return ["surat_izin_cuti", "surat_tugas_spg", "surat_tugas_screening", "surat_tugas_spv",
            "surat_tugas_perbantuan", "izin_bawa_hp", "surat_izin_terlambat", "retur_ke_supplier"].includes(type);
  };

  const needsReasonField = (type: string) => {
    return ["surat_peringatan_1", "surat_peringatan_2", "surat_peringatan_3",
            "surat_phk", "surat_izin_cuti", "surat_izin_terlambat", "retur_ke_supplier"].includes(type);
  };

  const allPositionSelected = staffForPosition.length > 0 && staffForPosition.every((s: any) => selectedRecipients.includes(s.nik));

  const selectedStaffDetails = selectedRecipients.map(nik => {
    const s = staffList.find((st: any) => st.nik === nik);
    return { nik, name: s?.namaLengkap || nik, jabatan: s?.jabatan || "", kodeGudang: s?.kodeGudang || "" };
  });

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100 dark:from-slate-900 dark:via-slate-800 dark:to-indigo-900">
        <Sidebar />
        <main className={cn("flex-1 overflow-auto transition-all duration-300", isExpanded ? "ml-64" : "ml-16")}>
          <div className="p-6 space-y-4">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-64 w-full" />
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100 dark:from-slate-900 dark:via-slate-800 dark:to-indigo-900">
      <Sidebar />
      <main className={cn("flex-1 overflow-auto transition-all duration-300", isExpanded ? "ml-64" : "ml-16")}>
        <div className="p-4 md:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <h1 className="text-2xl font-bold text-gray-900 dark:text-white">HR Letters (Surat)</h1>
              <p className="text-sm text-muted-foreground">
                {canCreate ? "Issue and manage HR letters for employees" : "View letters issued to you"}
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setShowManageSignature(true)}>
                <PenTool className="h-4 w-4 mr-1" />
                {savedSignature ? "My Signature" : "Setup Signature"}
              </Button>
              {canCreate && (
                <Button onClick={openCreateDialog}>
                  Issue New Letter
                </Button>
              )}
            </div>
          </div>

          {canCreate && (
            <div className="flex flex-col sm:flex-row gap-3">
              <Input
                placeholder="Search by name, NIK, position, or letter number..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="max-w-sm"
              />
              <Select value={filterType} onValueChange={setFilterType}>
                <SelectTrigger className="w-[220px]">
                  <SelectValue placeholder="All Types" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Types</SelectItem>
                  {LETTER_TYPES.map(t => (
                    <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={filterStatus} onValueChange={setFilterStatus}>
                <SelectTrigger className="w-[160px]">
                  <SelectValue placeholder="All Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="draft">Draft</SelectItem>
                  <SelectItem value="issued">Issued</SelectItem>
                  <SelectItem value="acknowledged">Acknowledged</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}

          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>No. Surat</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Recipient</TableHead>
                    <TableHead>Position</TableHead>
                    <TableHead>Counter</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredLetters.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="text-center text-muted-foreground py-8">
                        {canCreate ? "No letters found. Click 'Issue New Letter' to create one." : "No letters issued to you yet."}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredLetters.map((letter: any) => (
                      <TableRow key={letter.letterId} className="cursor-pointer hover:bg-muted/50" onClick={() => openDetail(letter)}>
                        <TableCell className="font-mono text-sm">{letter.letterNumber}</TableCell>
                        <TableCell>
                          <span className="text-sm">{LETTER_TYPE_MAP[letter.letterType] || letter.letterType}</span>
                        </TableCell>
                        <TableCell>
                          <div>
                            <div className="font-medium">{letter.recipientName}</div>
                            <div className="text-xs text-muted-foreground">{letter.recipientNik}</div>
                          </div>
                        </TableCell>
                        <TableCell className="text-sm">{letter.recipientPosition || "-"}</TableCell>
                        <TableCell className="text-sm">{letter.recipientCounter || "-"}</TableCell>
                        <TableCell className="text-sm">{letter.issuedDate || letter.createdAt?.split("T")[0] || "-"}</TableCell>
                        <TableCell>{getStatusBadge(letter.status)}</TableCell>
                        <TableCell className="text-right">
                          <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); openDetail(letter); }}>
                            View
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>

        {/* Create Letter Dialog */}
        <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
          <DialogContent className="max-w-3xl max-h-[90vh]">
            <DialogHeader>
              <DialogTitle>Issue New Letter</DialogTitle>
              <DialogDescription>Select a letter type, choose recipients by position, then fill in the details.</DialogDescription>
            </DialogHeader>
            <div className="space-y-4 overflow-y-auto max-h-[70vh] pr-2">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Letter Type *</Label>
                  <Select
                    value={formData.letterType}
                    onValueChange={(val) => setFormData(prev => ({ ...prev, letterType: val }))}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select letter type" />
                    </SelectTrigger>
                    <SelectContent>
                      {LETTER_TYPES.map(t => (
                        <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Brand</Label>
                  <Input
                    value={formData.brand}
                    onChange={(e) => setFormData(prev => ({ ...prev, brand: e.target.value }))}
                  />
                </div>
              </div>

              <div className="space-y-3 border rounded-lg p-4 bg-muted/30">
                <Label className="text-base font-semibold">Recipients *</Label>

                <div className="space-y-2">
                  <Label className="text-xs text-muted-foreground">Step 1: Select Position</Label>
                  <Select value={selectedPosition} onValueChange={(val) => { setSelectedPosition(val); }}>
                    <SelectTrigger>
                      <SelectValue placeholder="Choose a position..." />
                    </SelectTrigger>
                    <SelectContent>
                      {POSITION_OPTIONS.map(p => (
                        <SelectItem key={p} value={p}>{p}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {selectedPosition && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs text-muted-foreground">
                        Step 2: Select Employees ({staffForPosition.length} found for {selectedPosition})
                      </Label>
                      {staffForPosition.length > 0 && (
                        <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={toggleSelectAll}>
                          {allPositionSelected ? "Deselect All" : "Select All"}
                        </Button>
                      )}
                    </div>
                    <div className="max-h-48 overflow-y-auto border rounded-md bg-background">
                      {staffForPosition.length === 0 ? (
                        <div className="p-4 text-center text-sm text-muted-foreground">No staff found for this position</div>
                      ) : (
                        staffForPosition.map((s: any) => (
                          <div
                            key={s.nik}
                            className="flex items-center gap-3 px-3 py-2 hover:bg-muted/50 border-b last:border-b-0 cursor-pointer"
                            onClick={() => toggleRecipient(s.nik)}
                          >
                            <Checkbox
                              checked={selectedRecipients.includes(s.nik)}
                              onCheckedChange={() => toggleRecipient(s.nik)}
                            />
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-medium truncate">{s.namaLengkap}</div>
                              <div className="text-xs text-muted-foreground">
                                {s.nik} {s.kodeGudang ? `· ${s.kodeGudang}` : ""}
                              </div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {selectedRecipients.length > 0 && (
                  <div className="space-y-2 pt-2 border-t">
                    <Label className="text-xs text-muted-foreground">Selected Recipients ({selectedRecipients.length})</Label>
                    <div className="flex flex-wrap gap-2">
                      {selectedStaffDetails.map(s => (
                        <Badge key={s.nik} variant="secondary" className="flex items-center gap-1 pr-1">
                          <span className="text-xs">{s.name}</span>
                          <button
                            type="button"
                            className="ml-1 rounded-full hover:bg-gray-300 dark:hover:bg-gray-600 p-0.5"
                            onClick={() => removeRecipient(s.nik)}
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                          </button>
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {needsDateFields(formData.letterType) && (
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Effective Date</Label>
                    <Input
                      type="date"
                      value={formData.effectiveDate}
                      onChange={(e) => setFormData(prev => ({ ...prev, effectiveDate: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>End Date</Label>
                    <Input
                      type="date"
                      value={formData.endDate}
                      onChange={(e) => setFormData(prev => ({ ...prev, endDate: e.target.value }))}
                    />
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <Label>Subject / Perihal</Label>
                <Input
                  value={formData.subject}
                  onChange={(e) => setFormData(prev => ({ ...prev, subject: e.target.value }))}
                  placeholder={LETTER_TYPE_MAP[formData.letterType] || "Subject"}
                />
              </div>

              {needsReasonField(formData.letterType) && (
                <div className="space-y-2">
                  <Label>Reason / Alasan</Label>
                  <Textarea
                    value={formData.reason}
                    onChange={(e) => setFormData(prev => ({ ...prev, reason: e.target.value }))}
                    placeholder="Describe the reason..."
                    rows={3}
                  />
                </div>
              )}

              <div className="space-y-2">
                <Label>Additional Notes / Body</Label>
                <Textarea
                  value={formData.body}
                  onChange={(e) => setFormData(prev => ({ ...prev, body: e.target.value }))}
                  placeholder="Additional details..."
                  rows={3}
                />
              </div>
            </div>
            <div className="flex justify-between items-center pt-4 border-t">
              <span className="text-sm text-muted-foreground">
                {selectedRecipients.length > 1
                  ? `Will create ${selectedRecipients.length} letters (one per recipient)`
                  : selectedRecipients.length === 1
                  ? "Will create 1 letter"
                  : "No recipients selected"}
              </span>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setShowCreateDialog(false)}>Cancel</Button>
                <Button onClick={handleCreate} disabled={createMutation.isPending}>
                  {createMutation.isPending
                    ? "Creating..."
                    : selectedRecipients.length > 1
                    ? `Create ${selectedRecipients.length} Drafts`
                    : "Create as Draft"}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Detail / Edit Dialog */}
        <Dialog open={showDetailDialog} onOpenChange={setShowDetailDialog}>
          <DialogContent className="max-w-3xl max-h-[90vh]">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-3">
                <span>{LETTER_TYPE_MAP[selectedLetter?.letterType] || "Letter Detail"}</span>
                {getStatusBadge(selectedLetter?.status || "")}
              </DialogTitle>
              <DialogDescription asChild>
                <span>{selectedLetter?.letterNumber}</span>
              </DialogDescription>
            </DialogHeader>
            {selectedLetter && !editMode && (
              <div className="max-h-[65vh] overflow-y-auto">
                <LetterPreview letter={selectedLetter} />
              </div>
            )}
            {selectedLetter && editMode && canCreate && (
              <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-2">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Letter Number</Label>
                    <Input value={editFormData?.letterNumber || ""} disabled />
                  </div>
                  <div className="space-y-2">
                    <Label>Letter Type</Label>
                    <Select
                      value={editFormData?.letterType || ""}
                      onValueChange={(val) => setEditFormData((prev: any) => ({ ...prev, letterType: val }))}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {LETTER_TYPES.map(t => (
                          <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Recipient</Label>
                    <Select
                      value={editFormData?.recipientNik || ""}
                      onValueChange={(nik) => {
                        const s = staffList.find((st: any) => st.nik === nik);
                        if (s) {
                          setEditFormData((prev: any) => ({
                            ...prev,
                            recipientNik: s.nik,
                            recipientName: s.namaLengkap,
                            recipientPosition: s.jabatan || "",
                            recipientCounter: s.kodeGudang || "",
                          }));
                        }
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {staffList.map((s: any) => (
                          <SelectItem key={s.nik} value={s.nik}>{s.namaLengkap} ({s.nik})</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Brand</Label>
                    <Input
                      value={editFormData?.brand || ""}
                      onChange={(e) => setEditFormData((prev: any) => ({ ...prev, brand: e.target.value }))}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Position</Label>
                    <Input value={editFormData?.recipientPosition || ""} onChange={(e) => setEditFormData((prev: any) => ({ ...prev, recipientPosition: e.target.value }))} />
                  </div>
                  <div className="space-y-2">
                    <Label>Counter / Store</Label>
                    <Input value={editFormData?.recipientCounter || ""} onChange={(e) => setEditFormData((prev: any) => ({ ...prev, recipientCounter: e.target.value }))} />
                  </div>
                </div>
                {needsDateFields(editFormData?.letterType || "") && (
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Effective Date</Label>
                      <Input type="date" value={editFormData?.effectiveDate || ""} onChange={(e) => setEditFormData((prev: any) => ({ ...prev, effectiveDate: e.target.value }))} />
                    </div>
                    <div className="space-y-2">
                      <Label>End Date</Label>
                      <Input type="date" value={editFormData?.endDate || ""} onChange={(e) => setEditFormData((prev: any) => ({ ...prev, endDate: e.target.value }))} />
                    </div>
                  </div>
                )}
                <div className="space-y-2">
                  <Label>Subject / Perihal</Label>
                  <Input value={editFormData?.subject || ""} onChange={(e) => setEditFormData((prev: any) => ({ ...prev, subject: e.target.value }))} />
                </div>
                {needsReasonField(editFormData?.letterType || "") && (
                  <div className="space-y-2">
                    <Label>Reason / Alasan</Label>
                    <Textarea value={editFormData?.reason || ""} onChange={(e) => setEditFormData((prev: any) => ({ ...prev, reason: e.target.value }))} rows={3} />
                  </div>
                )}
                <div className="space-y-2">
                  <Label>Additional Notes / Body</Label>
                  <Textarea value={editFormData?.body || ""} onChange={(e) => setEditFormData((prev: any) => ({ ...prev, body: e.target.value }))} rows={3} />
                </div>
              </div>
            )}
            <div className="flex justify-between pt-4 border-t">
              <div className="flex gap-2">
                {canCreate && selectedLetter?.status === "draft" && (
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => {
                      if (confirm("Delete this draft letter?")) {
                        deleteMutation.mutate(selectedLetter.letterId);
                      }
                    }}
                    disabled={deleteMutation.isPending}
                  >
                    Delete
                  </Button>
                )}
                {!editMode && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const el = document.getElementById("letter-preview");
                      if (!el) return;
                      openPrintWindow({
                        sourceEl: el,
                        title: selectedLetter?.letterNumber || "Letter",
                        styles: HR_LETTER_PRINT_STYLES,
                      });
                    }}
                  >
                    Print
                  </Button>
                )}
              </div>
              <div className="flex gap-2">
                {canCreate && selectedLetter?.status === "draft" && !editMode && (
                  <>
                    <Button variant="outline" onClick={() => setEditMode(true)}>Edit</Button>
                    <Button
                      onClick={() => {
                        setSignatureAction("issue");
                        setShowSignatureDialog(true);
                      }}
                      disabled={issueMutation.isPending}
                      className="bg-blue-600 hover:bg-blue-700"
                    >
                      {issueMutation.isPending ? "Issuing..." : "Issue & Sign"}
                    </Button>
                  </>
                )}
                {canCreate && editMode && (
                  <>
                    <Button variant="outline" onClick={() => setEditMode(false)}>Cancel</Button>
                    <Button
                      onClick={() => updateMutation.mutate({ id: selectedLetter.letterId, data: editFormData })}
                      disabled={updateMutation.isPending}
                    >
                      {updateMutation.isPending ? "Saving..." : "Save Changes"}
                    </Button>
                  </>
                )}
                {selectedLetter?.status === "issued" && selectedLetter?.recipientNik === user?.sub && (
                  <Button
                    onClick={() => {
                      setSignatureAction("acknowledge");
                      setShowSignatureDialog(true);
                    }}
                    disabled={acknowledgeMutation.isPending}
                    className="bg-green-600 hover:bg-green-700"
                  >
                    {acknowledgeMutation.isPending ? "..." : "Sign & Acknowledge"}
                  </Button>
                )}
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Signature Dialog for Issue/Acknowledge */}
        <Dialog open={showSignatureDialog} onOpenChange={(open) => { if (!open) { setShowSignatureDialog(false); setSignatureAction(null); } }}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>
                {signatureAction === "issue" ? "Sign to Issue Letter" : "Sign to Acknowledge Letter"}
              </DialogTitle>
              <DialogDescription>
                {signatureAction === "issue"
                  ? "Your signature is required to issue this letter. It will appear on the document."
                  : "Your signature is required to acknowledge this letter. It confirms you have received and read it."}
              </DialogDescription>
            </DialogHeader>
            <SignaturePad
              savedSignature={savedSignature}
              showSaveOption={!savedSignature}
              title={signatureAction === "issue" ? "Issuer Signature" : "Recipient Signature"}
              onCancel={() => {
                setShowSignatureDialog(false);
                setSignatureAction(null);
              }}
              onSign={(signatureDataUrl, saveAsDefault) => {
                if (saveAsDefault && !savedSignature) {
                  saveSignatureMutation.mutate(signatureDataUrl);
                }
                if (signatureAction === "issue" && selectedLetter) {
                  issueMutation.mutate({ id: selectedLetter.letterId, issuerSignature: signatureDataUrl });
                } else if (signatureAction === "acknowledge" && selectedLetter) {
                  acknowledgeMutation.mutate({ id: selectedLetter.letterId, recipientSignature: signatureDataUrl });
                }
              }}
            />
          </DialogContent>
        </Dialog>

        {/* Manage Signature Dialog */}
        <Dialog open={showManageSignature} onOpenChange={setShowManageSignature}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>My Signature</DialogTitle>
              <DialogDescription>
                Manage your saved signature. Your signature will be used when issuing or acknowledging HR letters.
              </DialogDescription>
            </DialogHeader>
            {savedSignature ? (
              <div className="space-y-4">
                <div className="border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg p-4 bg-white dark:bg-gray-900">
                  <p className="text-xs text-muted-foreground mb-2">Current saved signature:</p>
                  <div className="flex justify-center">
                    <img src={savedSignature} alt="Saved signature" className="max-h-32 object-contain" />
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    className="flex-1"
                    onClick={() => {
                      setShowManageSignature(false);
                    }}
                  >
                    Close
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={() => {
                      if (confirm("Remove your saved signature? You can create a new one later.")) {
                        deleteSignatureMutation.mutate();
                      }
                    }}
                    disabled={deleteSignatureMutation.isPending}
                  >
                    <Trash2 className="h-4 w-4 mr-1" />
                    Remove
                  </Button>
                </div>
                <div className="border-t pt-4">
                  <p className="text-sm text-muted-foreground mb-3">Update your signature:</p>
                  <SignaturePad
                    savedSignature={null}
                    showSaveOption={false}
                    title="Draw New Signature"
                    onCancel={() => setShowManageSignature(false)}
                    onSign={(signatureDataUrl) => {
                      saveSignatureMutation.mutate(signatureDataUrl);
                      setShowManageSignature(false);
                    }}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center gap-3 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg">
                  <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <p className="text-sm text-amber-700 dark:text-amber-300">
                    You don't have a saved signature yet. Create one below to speed up future letter signing.
                  </p>
                </div>
                <SignaturePad
                  savedSignature={null}
                  showSaveOption={false}
                  title="Create Your Signature"
                  onCancel={() => setShowManageSignature(false)}
                  onSign={(signatureDataUrl) => {
                    saveSignatureMutation.mutate(signatureDataUrl);
                    setShowManageSignature(false);
                  }}
                />
              </div>
            )}
          </DialogContent>
        </Dialog>
      </main>
    </div>
  );
}

function formatDateIndo(dateStr: string | null | undefined) {
  if (!dateStr) return "-";
  const months = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

function LetterPreview({ letter }: { letter: any }) {
  const letterTitle = LETTER_TYPE_MAP[letter.letterType] || letter.letterType;

  return (
    <div className="bg-white border rounded-lg shadow-sm p-8 space-y-6 text-black print:shadow-none" id="letter-preview">
      <div className="text-center border-b-2 border-black pb-4">
        <h2 className="text-lg font-bold tracking-wide uppercase">{letter.brand || "RISE BED ACCESSORIES"}</h2>
        <p className="text-xs text-gray-600 mt-1">Human Resource Department</p>
      </div>

      <div className="flex justify-between text-sm">
        <div>
          <p>No: <span className="font-semibold">{letter.letterNumber}</span></p>
        </div>
        <div className="text-right">
          <p>Tanggal: <span className="font-semibold">{formatDateIndo(letter.issuedDate || letter.createdAt)}</span></p>
        </div>
      </div>

      <div className="text-center py-2">
        <h3 className="text-base font-bold underline uppercase">{letterTitle}</h3>
      </div>

      <div className="text-sm space-y-3">
        <p>Yang bertanda tangan di bawah ini:</p>
        <table className="ml-4">
          <tbody>
            <tr>
              <td className="pr-4 align-top py-0.5">Nama</td>
              <td className="pr-2 align-top py-0.5">:</td>
              <td className="font-medium py-0.5">{letter.issuedByName || "-"}</td>
            </tr>
            <tr>
              <td className="pr-4 align-top py-0.5">Jabatan</td>
              <td className="pr-2 align-top py-0.5">:</td>
              <td className="font-medium py-0.5">HRD</td>
            </tr>
          </tbody>
        </table>

        <p className="pt-2">Dengan ini menerangkan bahwa:</p>
        <table className="ml-4">
          <tbody>
            <tr>
              <td className="pr-4 align-top py-0.5 w-32">Nama</td>
              <td className="pr-2 align-top py-0.5">:</td>
              <td className="font-medium py-0.5">{letter.recipientName}</td>
            </tr>
            <tr>
              <td className="pr-4 align-top py-0.5">NIK</td>
              <td className="pr-2 align-top py-0.5">:</td>
              <td className="font-medium py-0.5">{letter.recipientNik}</td>
            </tr>
            <tr>
              <td className="pr-4 align-top py-0.5">Jabatan</td>
              <td className="pr-2 align-top py-0.5">:</td>
              <td className="font-medium py-0.5">{letter.recipientPosition || "-"}</td>
            </tr>
            {letter.recipientCounter && (
              <tr>
                <td className="pr-4 align-top py-0.5">Counter / Toko</td>
                <td className="pr-2 align-top py-0.5">:</td>
                <td className="font-medium py-0.5">{letter.recipientCounter}</td>
              </tr>
            )}
          </tbody>
        </table>

        {letter.subject && (
          <div className="pt-2">
            <p><span className="font-medium">Perihal:</span> {letter.subject}</p>
          </div>
        )}

        {(letter.effectiveDate || letter.endDate) && (
          <div className="pt-1">
            <p>
              <span className="font-medium">Berlaku:</span>{" "}
              {formatDateIndo(letter.effectiveDate)}
              {letter.endDate ? ` s/d ${formatDateIndo(letter.endDate)}` : ""}
            </p>
          </div>
        )}

        {letter.reason && (
          <div className="pt-2">
            <p className="font-medium">Alasan / Keterangan:</p>
            <p className="ml-4 whitespace-pre-wrap">{letter.reason}</p>
          </div>
        )}

        {letter.body && (
          <div className="pt-2">
            <p className="whitespace-pre-wrap">{letter.body}</p>
          </div>
        )}
      </div>

      <div className="pt-6 text-sm">
        <p>Demikian surat ini dibuat untuk dapat dipergunakan sebagaimana mestinya.</p>
      </div>

      <div className="grid grid-cols-2 gap-8 pt-8 text-sm text-center">
        <div>
          <p className="font-medium">Yang Menerima,</p>
          <div className="h-20 flex items-center justify-center">
            {letter.recipientSignature ? (
              <img src={letter.recipientSignature} alt="Recipient signature" className="max-h-16 object-contain" />
            ) : (
              <span className="text-xs text-gray-400 italic">( belum ditandatangani )</span>
            )}
          </div>
          <p className="font-medium border-t border-black pt-1 inline-block px-8">
            {letter.recipientName}
          </p>
          <p className="text-xs text-gray-500">{letter.recipientPosition}</p>
        </div>
        <div>
          <p className="font-medium">Hormat Kami,</p>
          <div className="h-20 flex items-center justify-center">
            {letter.issuerSignature ? (
              <img src={letter.issuerSignature} alt="Issuer signature" className="max-h-16 object-contain" />
            ) : (
              <span className="text-xs text-gray-400 italic">( belum ditandatangani )</span>
            )}
          </div>
          <p className="font-medium border-t border-black pt-1 inline-block px-8">
            {letter.issuedByName || "HRD"}
          </p>
          <p className="text-xs text-gray-500">HRD</p>
        </div>
      </div>

      {letter.acknowledgedAt && (
        <div className="mt-4 p-3 bg-green-50 border border-green-200 rounded text-xs text-green-700 text-center">
          Surat ini telah diterima dan diakui pada {new Date(letter.acknowledgedAt).toLocaleString("id-ID")}
        </div>
      )}
    </div>
  );
}
