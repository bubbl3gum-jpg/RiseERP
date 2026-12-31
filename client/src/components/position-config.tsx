import { useState, useMemo, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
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
import { Plus, Edit3, Trash2, Shield, Eye, Database } from "lucide-react";
import type { Position } from "@shared/schema";

const PAGE_ACCESS_PERMISSIONS = [
  { key: "canAccessDashboard", label: "Dashboard" },
  { key: "canAccessAnalytics", label: "Analytics" },
  { key: "canAccessSalesEntry", label: "Sales Entry" },
  { key: "canAccessSettlements", label: "Settlements" },
  { key: "canAccessPriceLists", label: "Price Lists" },
  { key: "canAccessDiscounts", label: "Discounts" },
  { key: "canAccessReferenceSheet", label: "Reference Sheet" },
  { key: "canAccessStoreInventory", label: "Store Inventory" },
  { key: "canAccessStockOpname", label: "Stock Opname" },
  { key: "canAccessTransfers", label: "Transfers" },
  { key: "canAccessPaymentMethods", label: "Payment Methods" },
  { key: "canAccessReceivables", label: "Receivables" },
  { key: "canAccessAdminSettings", label: "Admin Settings" },
] as const;

const SCOPE_TYPE_OPTIONS = [
  { value: "own", label: "Own Store Only", description: "Access only their assigned store" },
  { value: "assigned", label: "Assigned Stores", description: "Access specific assigned stores" },
  { value: "all", label: "All Stores", description: "Access all stores in the system" },
] as const;

const DATA_PERMISSIONS = [
  { key: "canCreateSales", label: "Create Sales" },
  { key: "canEditSales", label: "Edit Sales" },
  { key: "canDeleteSales", label: "Delete Sales" },
  { key: "canManageStock", label: "Manage Stock" },
  { key: "canApproveSettlements", label: "Approve Settlements" },
  { key: "canManageStaff", label: "Manage Staff" },
] as const;

const ALL_TOGGLE_PERMISSIONS = [
  ...PAGE_ACCESS_PERMISSIONS,
  ...DATA_PERMISSIONS,
];

const TOTAL_PERMISSIONS = ALL_TOGGLE_PERMISSIONS.length;

function countEnabled(position: Position): number {
  return ALL_TOGGLE_PERMISSIONS.filter(
    (p) => (position as any)[p.key] === true
  ).length;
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

export function PositionConfigContent() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [editingPosition, setEditingPosition] = useState<Position | null>(null);
  const [deletingPosition, setDeletingPosition] = useState<Position | null>(null);
  const [formName, setFormName] = useState("");
  const [formDescription, setFormDescription] = useState("");

  const { data: positions, isLoading } = useQuery<Position[]>({
    queryKey: ["/api/positions"],
    queryFn: async () => {
      const token = localStorage.getItem("accessToken");
      const headers: Record<string, string> = {};
      if (token) headers["Authorization"] = `Bearer ${token}`;
      const response = await fetch("/api/positions", {
        credentials: "include",
        headers,
      });
      if (!response.ok) throw new Error(`${response.status}: ${response.statusText}`);
      const data = await response.json();
      return Array.isArray(data) ? data : data.data || [];
    },
  });

  const createMutation = useMutation({
    mutationFn: async (data: { positionName: string; description: string }) => {
      const res = await apiRequest("POST", "/api/positions", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/positions"] });
      setShowCreateDialog(false);
      setFormName("");
      setFormDescription("");
      toast({ title: "Position created", description: "New position added successfully" });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message || "Failed to create position", variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: Record<string, any> }) => {
      const res = await apiRequest("PUT", `/api/positions/${id}`, data);
      return res.json();
    },
    onSuccess: (_result, variables) => {
      const isPermissionToggle = Object.keys(variables.data).length === 1 &&
        (ALL_TOGGLE_PERMISSIONS.some(p => p.key in variables.data) || 'scopeType' in variables.data);
      if (!isPermissionToggle) {
        queryClient.invalidateQueries({ queryKey: ["/api/positions"] });
        toast({ title: "Updated", description: "Position updated successfully" });
      }
    },
    onError: (error: any, variables) => {
      queryClient.setQueryData<Position[]>(["/api/positions"], (old) => {
        if (!old) return old;
        return old.map(p => {
          if (p.positionId !== variables.id) return p;
          const rollback: any = { ...p };
          for (const key of Object.keys(variables.data)) {
            rollback[key] = !variables.data[key];
          }
          return rollback;
        });
      });
      toast({ title: "Error", description: error.message || "Failed to update position", variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/positions/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/positions"] });
      setDeletingPosition(null);
      toast({ title: "Deleted", description: "Position deleted successfully" });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message || "Failed to delete position", variant: "destructive" });
    },
  });

  const handleTogglePermission = useCallback(
    (position: Position, key: string, value: boolean) => {
      queryClient.setQueryData<Position[]>(["/api/positions"], (old) => {
        if (!old) return old;
        return old.map(p => {
          if (p.positionId !== position.positionId) return p;
          return { ...p, [key]: value } as Position;
        });
      });
      updateMutation.mutate({
        id: position.positionId,
        data: { [key]: value },
      });
    },
    [updateMutation, queryClient]
  );

  const handleSaveEdit = () => {
    if (!editingPosition) return;
    updateMutation.mutate({
      id: editingPosition.positionId,
      data: { positionName: formName, description: formDescription },
    });
    setEditingPosition(null);
    setFormName("");
    setFormDescription("");
  };

  const openEditDialog = (position: Position) => {
    setFormName(position.positionName || "");
    setFormDescription(position.description || "");
    setEditingPosition(position);
  };

  const renderPermissionSection = (
    title: string,
    icon: any,
    permissions: readonly { key: string; label: string }[],
    position: Position,
    cols: string
  ) => (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        {icon}
        <span className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
          {title}
        </span>
      </div>
      <div className={`grid ${cols} gap-x-4 gap-y-2`}>
        {permissions.map((perm) => {
          const checked = (position as any)[perm.key] === true;
          return (
            <div key={perm.key} className="flex items-center gap-2">
              <Switch
                checked={checked}
                onCheckedChange={(val) =>
                  handleTogglePermission(position, perm.key, val)
                }
                className="scale-90"
              />
              <Label className="text-xs text-gray-700 dark:text-gray-300 cursor-pointer select-none">
                {perm.label}
              </Label>
            </div>
          );
        })}
      </div>
    </div>
  );

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="flex justify-between items-center">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-10 w-40" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-72 w-full rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <h3 className="text-xl font-semibold text-gray-900 dark:text-white">
            Position Configuration
          </h3>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
            Manage roles and their page access, scope, and data permissions
          </p>
        </div>
        <Button
          onClick={() => {
            setFormName("");
            setFormDescription("");
            setShowCreateDialog(true);
          }}
          className="gap-2"
        >
          <Plus className="h-4 w-4" />
          Add New Position
        </Button>
      </div>

      {!positions || positions.length === 0 ? (
        <Card className="bg-white/80 dark:bg-gray-900/80 backdrop-blur-xl border-white/20 dark:border-gray-800/50">
          <CardContent className="py-12 text-center">
            <Shield className="h-12 w-12 mx-auto text-gray-300 dark:text-gray-600 mb-3" />
            <p className="text-gray-500 dark:text-gray-400 text-lg font-medium">
              No positions configured
            </p>
            <p className="text-gray-400 dark:text-gray-500 text-sm mt-1">
              Add your first position to start managing permissions
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {positions.map((position, idx) => {
            const enabled = countEnabled(position);
            const accentColor = ACCENT_COLORS[idx % ACCENT_COLORS.length];

            return (
              <Card
                key={position.positionId}
                className={`bg-white/80 dark:bg-gray-900/80 backdrop-blur-xl border-white/20 dark:border-gray-800/50 border-l-4 ${accentColor}`}
              >
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <CardTitle className="text-base font-semibold text-gray-900 dark:text-white truncate">
                        {position.positionName}
                      </CardTitle>
                      {position.description && (
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 line-clamp-1">
                          {position.description}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <Badge
                        variant="secondary"
                        className="text-[10px] px-1.5 py-0 font-mono"
                      >
                        {enabled}/{TOTAL_PERMISSIONS}
                      </Badge>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        onClick={() => openEditDialog(position)}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                        onClick={() => setDeletingPosition(position)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 pt-0">
                  {renderPermissionSection(
                    "Page Access",
                    <Shield className="h-3.5 w-3.5 text-gray-400" />,
                    PAGE_ACCESS_PERMISSIONS,
                    position,
                    "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"
                  )}

                  <div className="border-t border-gray-100 dark:border-gray-800 pt-3">
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5">
                        <Eye className="h-3.5 w-3.5 text-gray-400" />
                        <span className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                          Store Scope
                        </span>
                      </div>
                      <div className="flex gap-2">
                        {SCOPE_TYPE_OPTIONS.map((option) => {
                          const isSelected = ((position as any).scopeType || 'own') === option.value;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              onClick={() => {
                                queryClient.setQueryData<Position[]>(["/api/positions"], (old) => {
                                  if (!old) return old;
                                  return old.map(p => {
                                    if (p.positionId !== position.positionId) return p;
                                    return { ...p, scopeType: option.value, scopeAllStores: option.value === 'all' } as Position;
                                  });
                                });
                                updateMutation.mutate({
                                  id: position.positionId,
                                  data: { scopeType: option.value, scopeAllStores: option.value === 'all' },
                                });
                              }}
                              className={`flex-1 px-3 py-2 rounded-lg border text-xs font-medium transition-all ${
                                isSelected
                                  ? "bg-blue-50 dark:bg-blue-950 border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300 ring-1 ring-blue-200 dark:ring-blue-800"
                                  : "bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800"
                              }`}
                            >
                              <div>{option.label}</div>
                              <div className="text-[10px] font-normal mt-0.5 opacity-70">{option.description}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-gray-100 dark:border-gray-800 pt-3">
                    {renderPermissionSection(
                      "Data Permissions",
                      <Database className="h-3.5 w-3.5 text-gray-400" />,
                      DATA_PERMISSIONS,
                      position,
                      "grid-cols-2 sm:grid-cols-3"
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog
        open={showCreateDialog}
        onOpenChange={(open) => {
          setShowCreateDialog(open);
          if (!open) {
            setFormName("");
            setFormDescription("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add New Position</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!formName.trim()) return;
              createMutation.mutate({
                positionName: formName.trim(),
                description: formDescription.trim(),
              });
            }}
            className="space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor="positionName">Position Name</Label>
              <Input
                id="positionName"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="e.g. Store Manager"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="description">Description</Label>
              <Input
                id="description"
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder="Brief description of this role"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowCreateDialog(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? "Creating..." : "Create"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!editingPosition}
        onOpenChange={(open) => {
          if (!open) {
            setEditingPosition(null);
            setFormName("");
            setFormDescription("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Position</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSaveEdit();
            }}
            className="space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor="editName">Position Name</Label>
              <Input
                id="editName"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="editDesc">Description</Label>
              <Input
                id="editDesc"
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditingPosition(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={updateMutation.isPending}>
                {updateMutation.isPending ? "Saving..." : "Save"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={!!deletingPosition}
        onOpenChange={(open) => {
          if (!open) setDeletingPosition(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Position</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete the position{" "}
              <strong>{deletingPosition?.positionName}</strong>? This action
              cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => {
                if (deletingPosition) {
                  deleteMutation.mutate(deletingPosition.positionId);
                }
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
