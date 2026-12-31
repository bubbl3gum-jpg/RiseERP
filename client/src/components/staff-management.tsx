import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { Checkbox } from "@/components/ui/checkbox";
import {
  Plus,
  Search,
  Edit3,
  Trash2,
  Phone,
  Mail,
  MapPin,
  Calendar,
  Building2,
  User,
  Upload,
  X,
  Check,
  Settings,
  Eye,
  EyeOff,
} from "lucide-react";
import { ImportModal } from "@/components/import-modal";
import type { Staff, Position } from "@shared/schema";

interface StoreOption {
  kodeGudang: string;
  namaGudang: string | null;
}

const ACCENT_COLORS = [
  "border-l-blue-500",
  "border-l-emerald-500",
  "border-l-violet-500",
  "border-l-amber-500",
  "border-l-rose-500",
  "border-l-cyan-500",
  "border-l-pink-500",
  "border-l-indigo-500",
];

const EMPTY_FORM = {
  nik: "",
  email: "",
  password: "",
  namaLengkap: "",
  kota: "",
  alamat: "",
  noHp: "",
  tempatLahir: "",
  tanggalLahir: "",
  tanggalMasuk: "",
  jabatan: "",
  kodeGudang: "",
};

export function StaffManagementContent() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [searchTerm, setSearchTerm] = useState("");
  const [filterPosition, setFilterPosition] = useState("all");
  const [filterStore, setFilterStore] = useState("all");
  const [filterActive, setFilterActive] = useState("all");

  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [editingStaff, setEditingStaff] = useState<Staff | null>(null);
  const [deletingStaff, setDeletingStaff] = useState<Staff | null>(null);
  const [formData, setFormData] = useState({ ...EMPTY_FORM });
  const [formAssignedStores, setFormAssignedStores] = useState<string[]>([]);
  const [inlineEditNik, setInlineEditNik] = useState<string | null>(null);
  const [inlineData, setInlineData] = useState<Record<string, string>>({});
  const [showFormPassword, setShowFormPassword] = useState(false);

  const fetchWithAuth = async (url: string) => {
    const token = localStorage.getItem("accessToken");
    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const response = await fetch(url, { credentials: "include", headers });
    if (!response.ok) throw new Error(`${response.status}: ${response.statusText}`);
    const data = await response.json();
    return Array.isArray(data) ? data : data.data || [];
  };

  const { data: staffList, isLoading: staffLoading } = useQuery<Staff[]>({
    queryKey: ["/api/staff"],
    queryFn: () => fetchWithAuth("/api/staff"),
  });

  const { data: positions } = useQuery<Position[]>({
    queryKey: ["/api/positions"],
    queryFn: () => fetchWithAuth("/api/positions"),
  });

  const { data: stores } = useQuery<StoreOption[]>({
    queryKey: ["/api/stores"],
    queryFn: () => fetchWithAuth("/api/stores"),
  });

  const { data: allStaffStores } = useQuery<Array<{ id: number; nik: string; kodeGudang: string }>>({
    queryKey: ["/api/staff-stores"],
    queryFn: () => fetchWithAuth("/api/staff-stores"),
  });

  const storeMap = useMemo(() => {
    const map = new Map<string, string>();
    if (stores) {
      stores.forEach((s) => map.set(s.kodeGudang, s.namaGudang || s.kodeGudang));
    }
    return map;
  }, [stores]);

  const createMutation = useMutation({
    mutationFn: async (data: Record<string, any>) => {
      const payload = { ...data };
      if (!payload.kodeGudang) delete payload.kodeGudang;
      const res = await apiRequest("POST", "/api/staff", payload);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/staff"] });
      setShowCreateDialog(false);
      setFormData({ ...EMPTY_FORM });
      toast({ title: "Staff created", description: "New staff member added successfully" });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message || "Failed to create staff", variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ nik, data }: { nik: string; data: Record<string, any> }) => {
      const payload = { ...data };
      if (!payload.password) delete payload.password;
      if (!payload.kodeGudang) payload.kodeGudang = null;
      const res = await apiRequest("PUT", `/api/staff/${nik}`, payload);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/staff"] });
      setEditingStaff(null);
      setFormData({ ...EMPTY_FORM });
      toast({ title: "Staff updated", description: "Staff member updated successfully" });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message || "Failed to update staff", variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (nik: string) => {
      await apiRequest("DELETE", `/api/staff/${nik}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/staff"] });
      setDeletingStaff(null);
      toast({ title: "Staff deleted", description: "Staff member deleted successfully" });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message || "Failed to delete staff", variant: "destructive" });
    },
  });

  const saveStaffStoresMutation = useMutation({
    mutationFn: async ({ nik, storeCodes }: { nik: string; storeCodes: string[] }) => {
      const res = await apiRequest("PUT", `/api/staff-stores/${nik}`, { storeCodes });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/staff-stores"] });
    },
  });

  const toggleActiveMutation = useMutation({
    mutationFn: async ({ nik, isActive }: { nik: string; isActive: boolean }) => {
      const res = await apiRequest("PUT", `/api/staff/${nik}`, { isActive });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/staff"] });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message || "Failed to toggle status", variant: "destructive" });
    },
  });

  const filteredStaff = useMemo(() => {
    if (!staffList) return [];
    let filtered = staffList;

    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      filtered = filtered.filter(
        (s) =>
          s.namaLengkap.toLowerCase().includes(q) ||
          s.nik.toLowerCase().includes(q) ||
          s.email.toLowerCase().includes(q) ||
          s.noHp.toLowerCase().includes(q)
      );
    }
    if (filterPosition !== "all") {
      filtered = filtered.filter((s) => s.jabatan === filterPosition);
    }
    if (filterStore !== "all") {
      if (filterStore === "unassigned") {
        filtered = filtered.filter((s) => !s.kodeGudang);
      } else {
        filtered = filtered.filter((s) => s.kodeGudang === filterStore);
      }
    }
    if (filterActive !== "all") {
      filtered = filtered.filter((s) => (filterActive === "active" ? s.isActive : !s.isActive));
    }

    return filtered;
  }, [staffList, searchTerm, filterPosition, filterStore, filterActive]);

  const groupedByPosition = useMemo(() => {
    const groups = new Map<string, Staff[]>();
    filteredStaff.forEach((s) => {
      const key = s.jabatan || "Unassigned Position";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(s);
    });
    return groups;
  }, [filteredStaff]);

  const stats = useMemo(() => {
    if (!staffList) return { total: 0, active: 0, inactive: 0, unassigned: 0 };
    return {
      total: staffList.length,
      active: staffList.filter((s) => s.isActive).length,
      inactive: staffList.filter((s) => !s.isActive).length,
      unassigned: staffList.filter((s) => !s.kodeGudang).length,
    };
  }, [staffList]);

  const startInlineEdit = (member: Staff) => {
    setInlineEditNik(member.nik);
    setInlineData({
      namaLengkap: member.namaLengkap,
      noHp: member.noHp,
      email: member.email,
      jabatan: member.jabatan,
      kodeGudang: member.kodeGudang || "",
    });
  };

  const cancelInlineEdit = () => {
    setInlineEditNik(null);
    setInlineData({});
  };

  const saveInlineEdit = () => {
    if (!inlineEditNik) return;
    const { jabatan, ...editableData } = inlineData;
    updateMutation.mutate(
      { nik: inlineEditNik, data: editableData },
      { onSuccess: () => cancelInlineEdit() }
    );
  };

  const openCreateDialog = () => {
    setFormData({ ...EMPTY_FORM });
    setFormAssignedStores([]);
    setShowFormPassword(false);
    setShowCreateDialog(true);
  };

  const openEditDialog = (staff: Staff) => {
    setFormData({
      nik: staff.nik,
      email: staff.email,
      password: staff.password || "",
      namaLengkap: staff.namaLengkap,
      kota: staff.kota,
      alamat: staff.alamat,
      noHp: staff.noHp,
      tempatLahir: staff.tempatLahir,
      tanggalLahir: staff.tanggalLahir || "",
      tanggalMasuk: staff.tanggalMasuk || "",
      jabatan: staff.jabatan,
      kodeGudang: staff.kodeGudang || "",
    });
    setFormAssignedStores(staffStoreMap.get(staff.nik) || []);
    setShowFormPassword(false);
    setEditingStaff(staff);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const scopeType = getPositionScopeType(formData.jabatan);
    
    if (editingStaff) {
      updateMutation.mutate({ nik: editingStaff.nik, data: formData }, {
        onSuccess: () => {
          if (scopeType === 'assigned') {
            saveStaffStoresMutation.mutate({ nik: editingStaff.nik, storeCodes: formAssignedStores });
          }
        },
      });
    } else {
      createMutation.mutate(formData, {
        onSuccess: () => {
          if (scopeType === 'assigned' && formData.nik) {
            saveStaffStoresMutation.mutate({ nik: formData.nik, storeCodes: formAssignedStores });
          }
        },
      });
    }
  };

  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return "-";
    try {
      return new Date(dateStr).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    } catch {
      return dateStr;
    }
  };

  const positionNames = useMemo(() => {
    if (!positions) return [];
    return positions.map((p) => p.positionName).filter(Boolean) as string[];
  }, [positions]);

  const getPositionScopeType = (jabatan: string): string => {
    if (!positions) return 'own';
    const pos = positions.find(p => p.positionName === jabatan);
    return (pos as any)?.scopeType || 'own';
  };

  const staffStoreMap = useMemo(() => {
    const map = new Map<string, string[]>();
    if (allStaffStores) {
      allStaffStores.forEach(ss => {
        if (!map.has(ss.nik)) map.set(ss.nik, []);
        map.get(ss.nik)!.push(ss.kodeGudang);
      });
    }
    return map;
  }, [allStaffStores]);

  if (staffLoading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-20 w-full rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-12 w-full rounded-lg" />
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <Skeleton key={i} className="h-48 w-full rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  const renderFormFields = () => (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-h-[60vh] overflow-y-auto pr-1">
      <div className="space-y-2">
        <Label htmlFor="nik">NIK (Employee ID)</Label>
        <Input
          id="nik"
          value={formData.nik}
          onChange={(e) => setFormData({ ...formData, nik: e.target.value })}
          placeholder="Employee ID"
          required
          disabled={!!editingStaff}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          type="email"
          value={formData.email}
          onChange={(e) => setFormData({ ...formData, email: e.target.value })}
          placeholder="staff@email.com"
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="password">Password</Label>
        <div className="relative">
          <Input
            id="password"
            type={showFormPassword ? "text" : "password"}
            value={formData.password}
            onChange={(e) => setFormData({ ...formData, password: e.target.value })}
            placeholder={editingStaff ? "" : "Enter password"}
            required={!editingStaff}
            className="pr-10"
          />
          <button
            type="button"
            onClick={() => setShowFormPassword(!showFormPassword)}
            className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-600"
          >
            {showFormPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
        {editingStaff && !formData.password && (
          <p className="text-xs text-amber-500">No password set for this staff member</p>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor="namaLengkap">Full Name</Label>
        <Input
          id="namaLengkap"
          value={formData.namaLengkap}
          onChange={(e) => setFormData({ ...formData, namaLengkap: e.target.value })}
          placeholder="Full name"
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="kota">City</Label>
        <Input
          id="kota"
          value={formData.kota}
          onChange={(e) => setFormData({ ...formData, kota: e.target.value })}
          placeholder="City"
          required
        />
      </div>
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor="alamat">Address</Label>
        <Input
          id="alamat"
          value={formData.alamat}
          onChange={(e) => setFormData({ ...formData, alamat: e.target.value })}
          placeholder="Full address"
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="noHp">Phone Number</Label>
        <Input
          id="noHp"
          type="tel"
          value={formData.noHp}
          onChange={(e) => setFormData({ ...formData, noHp: e.target.value })}
          placeholder="08xxxxxxxxxx"
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="tempatLahir">Place of Birth</Label>
        <Input
          id="tempatLahir"
          value={formData.tempatLahir}
          onChange={(e) => setFormData({ ...formData, tempatLahir: e.target.value })}
          placeholder="Place of birth"
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="tanggalLahir">Date of Birth</Label>
        <Input
          id="tanggalLahir"
          type="date"
          value={formData.tanggalLahir}
          onChange={(e) => setFormData({ ...formData, tanggalLahir: e.target.value })}
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="tanggalMasuk">Date Joined</Label>
        <Input
          id="tanggalMasuk"
          type="date"
          value={formData.tanggalMasuk}
          onChange={(e) => setFormData({ ...formData, tanggalMasuk: e.target.value })}
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="jabatan">Position</Label>
        <Select
          value={formData.jabatan}
          onValueChange={(val) => setFormData({ ...formData, jabatan: val })}
        >
          <SelectTrigger>
            <SelectValue placeholder="Select position" />
          </SelectTrigger>
          <SelectContent>
            {positionNames.map((name) => (
              <SelectItem key={name} value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="kodeGudang">Default / Own Store</Label>
        <Select
          value={formData.kodeGudang || "none"}
          onValueChange={(val) => setFormData({ ...formData, kodeGudang: val === "none" ? "" : val })}
        >
          <SelectTrigger>
            <SelectValue placeholder="Select store (optional)" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No Store Assignment</SelectItem>
            {stores?.map((s) => (
              <SelectItem key={s.kodeGudang} value={s.kodeGudang}>
                {s.namaGudang || s.kodeGudang}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {getPositionScopeType(formData.jabatan) === 'assigned' && (
        <div className="space-y-2 sm:col-span-2">
          <Label>Assigned Stores</Label>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Select the stores this staff member can access
          </p>
          <div className="border rounded-lg p-3 max-h-48 overflow-y-auto space-y-2 bg-gray-50 dark:bg-gray-900">
            {stores && stores.length > 0 ? (
              stores.map((s) => {
                const isChecked = formAssignedStores.includes(s.kodeGudang);
                return (
                  <label
                    key={s.kodeGudang}
                    className="flex items-center gap-2 cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-800 p-1.5 rounded"
                  >
                    <Checkbox
                      checked={isChecked}
                      onCheckedChange={(checked) => {
                        if (checked) {
                          setFormAssignedStores([...formAssignedStores, s.kodeGudang]);
                        } else {
                          setFormAssignedStores(formAssignedStores.filter(c => c !== s.kodeGudang));
                        }
                      }}
                    />
                    <span className="text-sm">
                      <span className="font-mono text-xs text-gray-500 mr-1">{s.kodeGudang}</span>
                      {s.namaGudang || s.kodeGudang}
                    </span>
                  </label>
                );
              })
            ) : (
              <p className="text-xs text-gray-400">No stores available</p>
            )}
          </div>
          {formAssignedStores.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1">
              {formAssignedStores.map((code) => (
                <Badge key={code} variant="secondary" className="text-xs gap-1">
                  {code}
                  <button
                    type="button"
                    onClick={() => setFormAssignedStores(formAssignedStores.filter(c => c !== code))}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card className="bg-white/80 dark:bg-gray-900/80 backdrop-blur-xl border-white/20 dark:border-gray-800/50">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-blue-100 dark:bg-blue-900/40">
                <User className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              </div>
              <div>
                <p className="text-2xl font-bold text-gray-900 dark:text-white">{stats.total}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">Total Staff</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="bg-white/80 dark:bg-gray-900/80 backdrop-blur-xl border-white/20 dark:border-gray-800/50">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-emerald-100 dark:bg-emerald-900/40">
                <User className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div>
                <p className="text-2xl font-bold text-gray-900 dark:text-white">{stats.active}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">Active</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="bg-white/80 dark:bg-gray-900/80 backdrop-blur-xl border-white/20 dark:border-gray-800/50">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-red-100 dark:bg-red-900/40">
                <User className="h-4 w-4 text-red-600 dark:text-red-400" />
              </div>
              <div>
                <p className="text-2xl font-bold text-gray-900 dark:text-white">{stats.inactive}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">Inactive</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="bg-white/80 dark:bg-gray-900/80 backdrop-blur-xl border-white/20 dark:border-gray-800/50">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-amber-100 dark:bg-amber-900/40">
                <Building2 className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              </div>
              <div>
                <p className="text-2xl font-bold text-gray-900 dark:text-white">{stats.unassigned}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">Unassigned</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between">
        <div className="flex flex-wrap gap-2 flex-1 w-full">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <Input
              placeholder="Search by name, NIK, email, phone..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9 h-9"
            />
          </div>
          <Select value={filterPosition} onValueChange={setFilterPosition}>
            <SelectTrigger className="h-9 w-[160px]">
              <SelectValue placeholder="Position" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Positions</SelectItem>
              {positionNames.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={filterStore} onValueChange={setFilterStore}>
            <SelectTrigger className="h-9 w-[160px]">
              <SelectValue placeholder="Store" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Stores</SelectItem>
              <SelectItem value="unassigned">Unassigned</SelectItem>
              {stores?.map((s) => (
                <SelectItem key={s.kodeGudang} value={s.kodeGudang}>
                  {s.namaGudang || s.kodeGudang}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={filterActive} onValueChange={setFilterActive}>
            <SelectTrigger className="h-9 w-[130px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="inactive">Inactive</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex gap-2 shrink-0">
          <Button variant="outline" onClick={() => setShowImportModal(true)} className="gap-2">
            <Upload className="h-4 w-4" />
            Import CSV
          </Button>
          <Button onClick={openCreateDialog} className="gap-2">
            <Plus className="h-4 w-4" />
            Add New Staff
          </Button>
        </div>
      </div>

      {filteredStaff.length === 0 ? (
        <Card className="bg-white/80 dark:bg-gray-900/80 backdrop-blur-xl border-white/20 dark:border-gray-800/50">
          <CardContent className="py-12 text-center">
            <User className="h-12 w-12 mx-auto text-gray-300 dark:text-gray-600 mb-3" />
            <p className="text-gray-500 dark:text-gray-400 text-lg font-medium">No staff found</p>
            <p className="text-gray-400 dark:text-gray-500 text-sm mt-1">
              {searchTerm || filterPosition !== "all" || filterStore !== "all" || filterActive !== "all"
                ? "Try adjusting your search or filters"
                : "Add your first staff member to get started"}
            </p>
          </CardContent>
        </Card>
      ) : (
        Array.from(groupedByPosition.entries()).map(([positionName, members], groupIdx) => {
          const accentColor = ACCENT_COLORS[groupIdx % ACCENT_COLORS.length];
          return (
            <div key={positionName} className="space-y-3">
              <div className="flex items-center gap-3 sticky top-0 z-10 py-2">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                  {positionName}
                </h3>
                <Badge variant="secondary" className="text-xs">
                  {members.length} {members.length === 1 ? "member" : "members"}
                </Badge>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {members.map((member) => {
                  const isInlineEditing = inlineEditNik === member.nik;
                  return (
                  <Card
                    key={member.nik}
                    className={`bg-white/80 dark:bg-gray-900/80 backdrop-blur-xl border-white/20 dark:border-gray-800/50 border-l-4 ${accentColor} ${
                      !member.isActive ? "opacity-60" : ""
                    } ${isInlineEditing ? "ring-2 ring-blue-400" : ""}`}
                  >
                    <CardContent className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          {isInlineEditing ? (
                            <Input
                              value={inlineData.namaLengkap || ""}
                              onChange={(e) => setInlineData({ ...inlineData, namaLengkap: e.target.value })}
                              className="h-7 text-sm font-semibold"
                              placeholder="Full Name"
                            />
                          ) : (
                            <p className="font-semibold text-gray-900 dark:text-white truncate">
                              {member.namaLengkap}
                            </p>
                          )}
                          <p className="text-xs text-gray-400 dark:text-gray-500 font-mono">{member.nik}</p>
                        </div>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          {member.isActive ? (
                            <Badge className="text-[10px] px-1.5 py-0 bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-400 border-0">
                              Active
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                              Inactive
                            </Badge>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {isInlineEditing ? (
                          <>
                            <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                              {member.jabatan}
                            </Badge>
                            <Select
                              value={inlineData.kodeGudang || "none"}
                              onValueChange={(val) => setInlineData({ ...inlineData, kodeGudang: val === "none" ? "" : val })}
                            >
                              <SelectTrigger className="h-6 text-[10px] w-auto min-w-[100px]">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="none">No Store</SelectItem>
                                {stores?.map((s) => (
                                  <SelectItem key={s.kodeGudang} value={s.kodeGudang}>
                                    {s.namaGudang || s.kodeGudang}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </>
                        ) : (
                          <>
                            <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                              {member.jabatan}
                            </Badge>
                            <Badge
                              variant="outline"
                              className={`text-[10px] px-1.5 py-0 ${
                                member.kodeGudang
                                  ? "border-blue-300 text-blue-600 dark:border-blue-600 dark:text-blue-400"
                                  : "border-gray-300 text-gray-500 dark:border-gray-600 dark:text-gray-400"
                              }`}
                            >
                              <Building2 className="h-2.5 w-2.5 mr-1" />
                              {member.kodeGudang ? storeMap.get(member.kodeGudang) || member.kodeGudang : "Unassigned"}
                            </Badge>
                            {(staffStoreMap.get(member.nik)?.length || 0) > 0 && (
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-purple-300 text-purple-600 dark:border-purple-600 dark:text-purple-400">
                                +{staffStoreMap.get(member.nik)!.length} assigned
                              </Badge>
                            )}
                          </>
                        )}
                      </div>

                      <div className="space-y-1.5 text-xs text-gray-600 dark:text-gray-400">
                        <div className="flex items-center gap-2">
                          <Phone className="h-3 w-3 flex-shrink-0" />
                          {isInlineEditing ? (
                            <Input
                              value={inlineData.noHp || ""}
                              onChange={(e) => setInlineData({ ...inlineData, noHp: e.target.value })}
                              className="h-6 text-xs flex-1"
                              placeholder="Phone number"
                            />
                          ) : (
                            <span className="truncate">{member.noHp}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <Mail className="h-3 w-3 flex-shrink-0" />
                          {isInlineEditing ? (
                            <Input
                              value={inlineData.email || ""}
                              onChange={(e) => setInlineData({ ...inlineData, email: e.target.value })}
                              className="h-6 text-xs flex-1"
                              placeholder="Email"
                            />
                          ) : (
                            <span className="truncate">{member.email}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <Calendar className="h-3 w-3 flex-shrink-0" />
                          <span>Joined {formatDate(member.tanggalMasuk)}</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-gray-100 dark:border-gray-800">
                        <div className="flex items-center gap-2">
                          <Switch
                            checked={member.isActive ?? true}
                            onCheckedChange={(checked) =>
                              toggleActiveMutation.mutate({ nik: member.nik, isActive: checked })
                            }
                            className="scale-75"
                          />
                          <span className="text-[10px] text-gray-400">
                            {member.isActive ? "Active" : "Inactive"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          {isInlineEditing ? (
                            <>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-green-600 hover:text-green-700 hover:bg-green-50 dark:hover:bg-green-950"
                                onClick={saveInlineEdit}
                                disabled={updateMutation.isPending}
                              >
                                <Check className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                onClick={cancelInlineEdit}
                              >
                                <X className="h-3.5 w-3.5" />
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                onClick={() => startInlineEdit(member)}
                                title="Quick edit"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                onClick={() => openEditDialog(member)}
                                title="Full edit"
                              >
                                <Settings className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                                onClick={() => setDeletingStaff(member)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                  );
                })}
              </div>
            </div>
          );
        })
      )}

      <Dialog
        open={showCreateDialog}
        onOpenChange={(open) => {
          setShowCreateDialog(open);
          if (!open) setFormData({ ...EMPTY_FORM });
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Add New Staff</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            {renderFormFields()}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setShowCreateDialog(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? "Creating..." : "Create Staff"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!editingStaff}
        onOpenChange={(open) => {
          if (!open) {
            setEditingStaff(null);
            setFormData({ ...EMPTY_FORM });
          }
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Edit Staff</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            {renderFormFields()}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setEditingStaff(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={updateMutation.isPending}>
                {updateMutation.isPending ? "Saving..." : "Save Changes"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ImportModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        title="Import Staff Data"
        tableName="staff"
        queryKey="/api/staff"
        endpoint="/api/import"
        acceptedFormats=".csv,.xlsx,.xls"
        sampleData={[
          "nik,email,password,namaLengkap,kota,alamat,noHp,tempatLahir,tanggalLahir,tanggalMasuk,jabatan,kodeGudang",
          "SPG001,staff@email.com,password123,John Doe,Jakarta,Jl. Example 1,08123456789,Jakarta,1990-01-01,2024-01-01,SPG,B-C.SC",
        ]}
      />

      <AlertDialog
        open={!!deletingStaff}
        onOpenChange={(open) => {
          if (!open) setDeletingStaff(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Staff Member</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete <strong>{deletingStaff?.namaLengkap}</strong> (
              {deletingStaff?.nik})? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => {
                if (deletingStaff) deleteMutation.mutate(deletingStaff.nik);
              }}
            >
              {deleteMutation.isPending ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
