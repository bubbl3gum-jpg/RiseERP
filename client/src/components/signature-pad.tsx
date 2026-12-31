import { useRef, useEffect, useState, useCallback } from "react";
import SignaturePadLib from "signature_pad";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Eraser, Upload, PenTool, Save } from "lucide-react";

interface SignaturePadProps {
  onSign: (signatureDataUrl: string, saveAsDefault: boolean) => void;
  onCancel: () => void;
  savedSignature?: string | null;
  showSaveOption?: boolean;
  title?: string;
}

export function SignaturePad({
  onSign,
  onCancel,
  savedSignature,
  showSaveOption = true,
  title = "Sign Here",
}: SignaturePadProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const padRef = useRef<SignaturePadLib | null>(null);
  const [isEmpty, setIsEmpty] = useState(true);
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [usingSaved, setUsingSaved] = useState(false);
  const [currentSignature, setCurrentSignature] = useState<string | null>(null);

  const resizeCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const container = canvas.parentElement;
    if (!container) return;

    const ratio = Math.max(window.devicePixelRatio || 1, 1);
    const width = container.clientWidth;
    const height = 200;

    canvas.width = width * ratio;
    canvas.height = height * ratio;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.scale(ratio, ratio);
    }

    if (padRef.current) {
      padRef.current.clear();
    }
    setIsEmpty(true);
    setUsingSaved(false);
    setCurrentSignature(null);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ratio = Math.max(window.devicePixelRatio || 1, 1);
    const container = canvas.parentElement;
    const width = container ? container.clientWidth : 400;
    const height = 200;

    canvas.width = width * ratio;
    canvas.height = height * ratio;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.scale(ratio, ratio);
    }

    const pad = new SignaturePadLib(canvas, {
      backgroundColor: "rgba(255, 255, 255, 0)",
      penColor: "rgb(0, 0, 0)",
      minWidth: 1,
      maxWidth: 3,
    });

    pad.addEventListener("endStroke", () => {
      setIsEmpty(pad.isEmpty());
      setUsingSaved(false);
      setCurrentSignature(null);
    });

    padRef.current = pad;

    window.addEventListener("resize", resizeCanvas);
    return () => {
      pad.off();
      window.removeEventListener("resize", resizeCanvas);
    };
  }, [resizeCanvas]);

  const handleClear = () => {
    padRef.current?.clear();
    setIsEmpty(true);
    setUsingSaved(false);
    setCurrentSignature(null);
  };

  const handleUseSaved = () => {
    if (!savedSignature || !canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const img = new Image();
    img.onload = () => {
      padRef.current?.clear();
      const ratio = Math.max(window.devicePixelRatio || 1, 1);
      const canvasWidth = canvas.width / ratio;
      const canvasHeight = canvas.height / ratio;

      const scale = Math.min(
        (canvasWidth * 0.8) / img.width,
        (canvasHeight * 0.8) / img.height
      );
      const drawWidth = img.width * scale;
      const drawHeight = img.height * scale;
      const x = (canvasWidth - drawWidth) / 2;
      const y = (canvasHeight - drawHeight) / 2;

      ctx.drawImage(img, x, y, drawWidth, drawHeight);
      setIsEmpty(false);
      setUsingSaved(true);
      setCurrentSignature(savedSignature);
    };
    img.src = savedSignature;
  };

  const handleUpload = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/jpg";
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (event) => {
        const dataUrl = event.target?.result as string;
        if (!canvasRef.current) return;

        const canvas = canvasRef.current;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const img = new Image();
        img.onload = () => {
          padRef.current?.clear();
          const ratio = Math.max(window.devicePixelRatio || 1, 1);
          const canvasWidth = canvas.width / ratio;
          const canvasHeight = canvas.height / ratio;

          const scale = Math.min(
            (canvasWidth * 0.8) / img.width,
            (canvasHeight * 0.8) / img.height
          );
          const drawWidth = img.width * scale;
          const drawHeight = img.height * scale;
          const x = (canvasWidth - drawWidth) / 2;
          const y = (canvasHeight - drawHeight) / 2;

          ctx.drawImage(img, x, y, drawWidth, drawHeight);
          setIsEmpty(false);
          setUsingSaved(false);
          setCurrentSignature(dataUrl);
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  const handleConfirm = () => {
    if (usingSaved && savedSignature) {
      onSign(savedSignature, false);
      return;
    }

    if (currentSignature) {
      onSign(currentSignature, saveAsDefault);
      return;
    }

    if (padRef.current && !padRef.current.isEmpty()) {
      const dataUrl = padRef.current.toDataURL("image/png");
      onSign(dataUrl, saveAsDefault);
      return;
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300">
          {title}
        </h3>
        <div className="flex gap-2">
          {savedSignature && (
            <Button
              type="button"
              variant={usingSaved ? "default" : "outline"}
              size="sm"
              onClick={handleUseSaved}
            >
              <Save className="h-3.5 w-3.5 mr-1" />
              Use Saved
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleUpload}
          >
            <Upload className="h-3.5 w-3.5 mr-1" />
            Upload
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleClear}
          >
            <Eraser className="h-3.5 w-3.5 mr-1" />
            Clear
          </Button>
        </div>
      </div>

      <div className="relative border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-900 overflow-hidden">
        <canvas
          ref={canvasRef}
          className="w-full touch-none cursor-crosshair"
        />
        {isEmpty && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="flex items-center gap-2 text-gray-400 dark:text-gray-500">
              <PenTool className="h-5 w-5" />
              <span className="text-sm">Draw your signature here</span>
            </div>
          </div>
        )}
      </div>

      {showSaveOption && !usingSaved && (
        <div className="flex items-center space-x-2">
          <Checkbox
            id="save-signature"
            checked={saveAsDefault}
            onCheckedChange={(checked) => setSaveAsDefault(!!checked)}
          />
          <Label
            htmlFor="save-signature"
            className="text-sm text-gray-600 dark:text-gray-400 cursor-pointer"
          >
            Save as my default signature
          </Label>
        </div>
      )}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          onClick={handleConfirm}
          disabled={isEmpty}
          className="bg-green-600 hover:bg-green-700"
        >
          Confirm Signature
        </Button>
      </div>
    </div>
  );
}
