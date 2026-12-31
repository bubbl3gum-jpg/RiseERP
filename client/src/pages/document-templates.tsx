import { useState } from "react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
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
import { FileText, Plus, Edit3, Trash2, Eye, Loader2 } from "lucide-react";

interface DocumentTemplate {
  template_id: number;
  template_name: string;
  template_type: string;
  description: string | null;
  header_html: string | null;
  body_html: string;
  footer_html: string | null;
  css_styles: string | null;
  paper_size: string;
  orientation: string;
  margin_top: number;
  margin_bottom: number;
  margin_left: number;
  margin_right: number;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

const TEMPLATE_TYPES = [
  { value: "piutang_statement", label: "Monthly Receivable Statement" },
  { value: "invoice", label: "Invoice" },
  { value: "delivery_note", label: "Delivery Note" },
  { value: "receipt", label: "Receipt" },
  { value: "transfer_order", label: "Transfer Order" },
  { value: "stock_report", label: "Stock Report" },
  { value: "custom", label: "Custom Letter" },
];

const DEFAULT_FORM = {
  templateName: "",
  templateType: "piutang_statement",
  description: "",
  headerHtml: "",
  bodyHtml: "",
  footerHtml: "",
  cssStyles: "",
  paperSize: "A4",
  orientation: "portrait",
  marginTop: 20,
  marginBottom: 20,
  marginLeft: 20,
  marginRight: 20,
};

export default function DocumentTemplates() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { isExpanded } = useSidebar();
  const { isLoading: authLoading } = useStoreAuth();

  const [showModal, setShowModal] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<DocumentTemplate | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [previewingId, setPreviewingId] = useState<number | null>(null);
  const [formData, setFormData] = useState(DEFAULT_FORM);
  const [activeTab, setActiveTab] = useState<"settings" | "header" | "body" | "footer" | "css">("settings");

  const { data: templates, isLoading } = useQuery<DocumentTemplate[]>({
    queryKey: ["/api/document-templates"],
  });

  const createMutation = useMutation({
    mutationFn: async (data: typeof DEFAULT_FORM) => {
      const res = await apiRequest("POST", "/api/document-templates", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/document-templates"] });
      setShowModal(false);
      setFormData(DEFAULT_FORM);
      toast({ title: "Template Created", description: "Document template created successfully." });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message || "Failed to create template", variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: Partial<typeof DEFAULT_FORM> }) => {
      const res = await apiRequest("PATCH", `/api/document-templates/${id}`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/document-templates"] });
      setShowModal(false);
      setEditingTemplate(null);
      setFormData(DEFAULT_FORM);
      toast({ title: "Template Updated", description: "Document template updated successfully." });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message || "Failed to update template", variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/document-templates/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/document-templates"] });
      setDeletingId(null);
      toast({ title: "Deleted", description: "Template has been deactivated." });
    },
    onError: (error: any) => {
      toast({ title: "Error", description: error.message || "Failed to delete template", variant: "destructive" });
    },
  });

  const handleEdit = (template: DocumentTemplate) => {
    setEditingTemplate(template);
    setFormData({
      templateName: template.template_name,
      templateType: template.template_type,
      description: template.description || "",
      headerHtml: template.header_html || "",
      bodyHtml: template.body_html || "",
      footerHtml: template.footer_html || "",
      cssStyles: template.css_styles || "",
      paperSize: template.paper_size || "A4",
      orientation: template.orientation || "portrait",
      marginTop: template.margin_top || 20,
      marginBottom: template.margin_bottom || 20,
      marginLeft: template.margin_left || 20,
      marginRight: template.margin_right || 20,
    });
    setActiveTab("settings");
    setShowModal(true);
  };

  const handleCreate = () => {
    setEditingTemplate(null);
    setFormData(DEFAULT_FORM);
    setActiveTab("settings");
    setShowModal(true);
  };

  const handleSubmit = () => {
    if (!formData.templateName || !formData.bodyHtml) {
      toast({ title: "Validation Error", description: "Template name and body HTML are required.", variant: "destructive" });
      return;
    }
    if (editingTemplate) {
      updateMutation.mutate({ id: editingTemplate.template_id, data: formData });
    } else {
      createMutation.mutate(formData);
    }
  };

  const handlePreview = async (template: DocumentTemplate) => {
    setPreviewingId(template.template_id);
    try {
      const sampleData = {
        company_name: "SalesStock",
        company_address: "Jakarta, Indonesia",
        customer_name: "Sample Customer",
        statement_number: "STM-2602-0001",
        month_name: "February",
        year: "2026",
        generated_date: new Date().toLocaleDateString("id-ID"),
        total_debit: "Rp 10.000.000",
        total_credit: "Rp 5.000.000",
        balance: "Rp 5.000.000",
        margin_percent: "5%",
        margin_amount: "Rp 250.000",
        additional_fee_percent: "2%",
        additional_fee_amount: "Rp 100.000",
        nett_receivable: "Rp 4.650.000",
        prepared_by: "Admin",
        approved_by: "Manager",
        entries: [
          { date: "01/02/2026", description: "Sales Invoice #001", debit: "Rp 5.000.000", credit: "-", balance: "Rp 5.000.000" },
          { date: "15/02/2026", description: "Settlement #001", debit: "-", credit: "Rp 2.500.000", balance: "Rp 2.500.000" },
          { date: "20/02/2026", description: "Sales Invoice #002", debit: "Rp 5.000.000", credit: "-", balance: "Rp 7.500.000" },
          { date: "28/02/2026", description: "Settlement #002", debit: "-", credit: "Rp 2.500.000", balance: "Rp 5.000.000" },
        ],
      };

      const response = await fetch("/api/generate-pdf/preview", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          headerHtml: template.header_html,
          bodyHtml: template.body_html,
          footerHtml: template.footer_html,
          cssStyles: template.css_styles,
          sampleData,
          options: {
            paperSize: template.paper_size,
            orientation: template.orientation,
            marginTop: template.margin_top,
            marginBottom: template.margin_bottom,
            marginLeft: template.margin_left,
            marginRight: template.margin_right,
          },
        }),
      });

      if (!response.ok) throw new Error("Preview generation failed");

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error: any) {
      toast({ title: "Preview Failed", description: error.message, variant: "destructive" });
    } finally {
      setPreviewingId(null);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
        <Skeleton className="w-32 h-8" />
      </div>
    );
  }

  const tabs = [
    { key: "settings" as const, label: "Settings" },
    { key: "header" as const, label: "Header HTML" },
    { key: "body" as const, label: "Body HTML" },
    { key: "footer" as const, label: "Footer HTML" },
    { key: "css" as const, label: "CSS Styles" },
  ];

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <Sidebar />
      <main className={cn("flex-1 overflow-auto transition-all duration-300", isExpanded ? "ml-64" : "ml-16")}>
        <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h1 className="text-3xl font-bold text-gray-900 dark:text-white flex items-center gap-3">
                <FileText className="w-8 h-8 text-blue-600" />
                Document Templates
              </h1>
              <p className="text-gray-500 dark:text-gray-400 mt-1">
                Manage letter and document templates for PDF generation
              </p>
            </div>
            <Button className="gap-2 bg-blue-600 hover:bg-blue-700" onClick={handleCreate}>
              <Plus className="w-4 h-4" /> New Template
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {isLoading ? (
              [1, 2, 3].map(i => (
                <Card key={i} className="bg-white dark:bg-gray-800">
                  <CardContent className="p-6">
                    <Skeleton className="h-6 w-3/4 mb-2" />
                    <Skeleton className="h-4 w-1/2 mb-4" />
                    <Skeleton className="h-4 w-full" />
                  </CardContent>
                </Card>
              ))
            ) : !templates || templates.length === 0 ? (
              <div className="col-span-full">
                <Card className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                  <CardContent className="p-12 text-center">
                    <FileText className="w-12 h-12 text-gray-300 dark:text-gray-600 mx-auto mb-4" />
                    <p className="text-gray-500 dark:text-gray-400">No document templates yet</p>
                    <p className="text-sm text-gray-400 dark:text-gray-300 mt-1">Create your first template to start generating PDFs</p>
                  </CardContent>
                </Card>
              </div>
            ) : (
              templates.map((template) => (
                <Card key={template.template_id} className="bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 hover:shadow-lg transition-shadow">
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between">
                      <div className="flex-1 min-w-0">
                        <CardTitle className="text-base truncate">{template.template_name}</CardTitle>
                        <Badge variant="outline" className="mt-1 text-xs">
                          {TEMPLATE_TYPES.find(t => t.value === template.template_type)?.label || template.template_type}
                        </Badge>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-0">
                    {template.description && (
                      <p className="text-sm text-gray-500 dark:text-gray-400 mb-3 line-clamp-2">{template.description}</p>
                    )}
                    <div className="flex items-center gap-2 text-xs text-gray-400 dark:text-gray-300 mb-4">
                      <span>{template.paper_size}</span>
                      <span>|</span>
                      <span>{template.orientation}</span>
                      {template.created_by && (
                        <>
                          <span>|</span>
                          <span>by {template.created_by}</span>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/30"
                        onClick={() => handlePreview(template)}
                        disabled={previewingId === template.template_id}
                        title="Preview"
                      >
                        {previewingId === template.template_id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 text-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700"
                        onClick={() => handleEdit(template)}
                        title="Edit"
                      >
                        <Edit3 className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30"
                        onClick={() => setDeletingId(template.template_id)}
                        title="Delete"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        </div>
      </main>

      <Dialog open={showModal} onOpenChange={(open) => { if (!open) { setShowModal(false); setEditingTemplate(null); } }}>
        <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingTemplate ? "Edit Template" : "Create New Template"}</DialogTitle>
            <DialogDescription>
              {editingTemplate ? "Modify the document template settings and HTML content." : "Create a new document template with HTML content for PDF generation."}
            </DialogDescription>
          </DialogHeader>

          <div className="flex border-b border-gray-200 dark:border-gray-700 mb-4">
            {tabs.map(tab => (
              <button
                key={tab.key}
                className={cn(
                  "px-4 py-2 text-sm font-medium border-b-2 transition-colors",
                  activeTab === tab.key
                    ? "border-blue-600 text-blue-600"
                    : "border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400"
                )}
                onClick={() => setActiveTab(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab === "settings" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Template Name *</Label>
                  <Input
                    value={formData.templateName}
                    onChange={(e) => setFormData({ ...formData, templateName: e.target.value })}
                    placeholder="e.g. Monthly Statement"
                  />
                </div>
                <div>
                  <Label>Template Type *</Label>
                  <Select value={formData.templateType} onValueChange={(v) => setFormData({ ...formData, templateType: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {TEMPLATE_TYPES.map(t => (
                        <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div>
                <Label>Description</Label>
                <Input
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="Brief description of this template"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Paper Size</Label>
                  <Select value={formData.paperSize} onValueChange={(v) => setFormData({ ...formData, paperSize: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="A4">A4</SelectItem>
                      <SelectItem value="Letter">Letter</SelectItem>
                      <SelectItem value="Legal">Legal</SelectItem>
                      <SelectItem value="A3">A3</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Orientation</Label>
                  <Select value={formData.orientation} onValueChange={(v) => setFormData({ ...formData, orientation: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="portrait">Portrait</SelectItem>
                      <SelectItem value="landscape">Landscape</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-4 gap-4">
                <div>
                  <Label>Top (mm)</Label>
                  <Input type="number" value={formData.marginTop} onChange={(e) => setFormData({ ...formData, marginTop: Number(e.target.value) })} />
                </div>
                <div>
                  <Label>Bottom (mm)</Label>
                  <Input type="number" value={formData.marginBottom} onChange={(e) => setFormData({ ...formData, marginBottom: Number(e.target.value) })} />
                </div>
                <div>
                  <Label>Left (mm)</Label>
                  <Input type="number" value={formData.marginLeft} onChange={(e) => setFormData({ ...formData, marginLeft: Number(e.target.value) })} />
                </div>
                <div>
                  <Label>Right (mm)</Label>
                  <Input type="number" value={formData.marginRight} onChange={(e) => setFormData({ ...formData, marginRight: Number(e.target.value) })} />
                </div>
              </div>
              <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-4 text-sm">
                <p className="font-medium text-blue-800 dark:text-blue-300 mb-2">Template Variables</p>
                <p className="text-blue-700 dark:text-blue-300 text-xs">
                  Use <code className="bg-blue-100 dark:bg-blue-800 px-1 rounded">{`{{variable_name}}`}</code> in your HTML.
                  For loops, use <code className="bg-blue-100 dark:bg-blue-800 px-1 rounded">{`{{#items}}...{{/items}}`}</code>.
                </p>
                <p className="text-blue-600 dark:text-blue-500 text-xs mt-1">
                  Available for statements: company_name, customer_name, month_name, year, total_debit, total_credit, balance, nett_receivable, entries (date, description, debit, credit, balance)
                </p>
              </div>
            </div>
          )}

          {activeTab === "header" && (
            <div>
              <Label>Header HTML</Label>
              <Textarea
                className="font-mono text-xs min-h-[300px]"
                value={formData.headerHtml}
                onChange={(e) => setFormData({ ...formData, headerHtml: e.target.value })}
                placeholder="<div class='header'>...</div>"
              />
            </div>
          )}

          {activeTab === "body" && (
            <div>
              <Label>Body HTML *</Label>
              <Textarea
                className="font-mono text-xs min-h-[400px]"
                value={formData.bodyHtml}
                onChange={(e) => setFormData({ ...formData, bodyHtml: e.target.value })}
                placeholder="<table>...</table>"
              />
            </div>
          )}

          {activeTab === "footer" && (
            <div>
              <Label>Footer HTML</Label>
              <Textarea
                className="font-mono text-xs min-h-[300px]"
                value={formData.footerHtml}
                onChange={(e) => setFormData({ ...formData, footerHtml: e.target.value })}
                placeholder="<div class='footer'>...</div>"
              />
            </div>
          )}

          {activeTab === "css" && (
            <div>
              <Label>CSS Styles</Label>
              <Textarea
                className="font-mono text-xs min-h-[400px]"
                value={formData.cssStyles}
                onChange={(e) => setFormData({ ...formData, cssStyles: e.target.value })}
                placeholder="body { font-family: Arial; }"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-4 border-t">
            <Button variant="outline" onClick={() => { setShowModal(false); setEditingTemplate(null); }}>
              Cancel
            </Button>
            <Button
              className="bg-blue-600 hover:bg-blue-700"
              onClick={handleSubmit}
              disabled={createMutation.isPending || updateMutation.isPending || !formData.templateName || !formData.bodyHtml}
            >
              {createMutation.isPending || updateMutation.isPending ? "Saving..." : editingTemplate ? "Update" : "Create"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deletingId !== null} onOpenChange={(open) => { if (!open) setDeletingId(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Template</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete this template? It will be deactivated and no longer available for PDF generation.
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
