import { useState, useEffect, useRef, useCallback } from "react";
import { Html5Qrcode, Html5QrcodeSupportedFormats } from "html5-qrcode";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Camera, CameraOff, Volume2 } from "lucide-react";

interface BarcodeScannerProps {
  onScan: (decodedText: string) => void;
  onError?: (error: string) => void;
  continuous?: boolean;
}

export function BarcodeScanner({ onScan, onError, continuous = true }: BarcodeScannerProps) {
  const [isScanning, setIsScanning] = useState(false);
  const [lastScanned, setLastScanned] = useState<string | null>(null);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const scannedSetRef = useRef<Set<string>>(new Set());

  const stopScanning = useCallback(async () => {
    if (scannerRef.current) {
      try {
        const state = scannerRef.current.getState();
        if (state === 2) {
          await scannerRef.current.stop();
        }
      } catch (e) {
        // ignore stop errors
      }
      scannerRef.current = null;
    }
    setIsScanning(false);
  }, []);

  const startScanning = useCallback(async () => {
    if (!containerRef.current) return;

    try {
      const scannerId = "barcode-scanner-region";
      const scanner = new Html5Qrcode(scannerId, {
        formatsToSupport: [
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8,
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.CODE_39,
          Html5QrcodeSupportedFormats.UPC_A,
          Html5QrcodeSupportedFormats.UPC_E,
          Html5QrcodeSupportedFormats.QR_CODE,
        ],
        verbose: false,
      });

      scannerRef.current = scanner;

      await scanner.start(
        { facingMode: "environment" },
        {
          fps: 10,
          qrbox: { width: 250, height: 150 },
          aspectRatio: 1.5,
        },
        (decodedText) => {
          if (continuous) {
            if (!scannedSetRef.current.has(decodedText)) {
              scannedSetRef.current.add(decodedText);
              setLastScanned(decodedText);
              onScan(decodedText);
            }
          } else {
            setLastScanned(decodedText);
            onScan(decodedText);
            stopScanning();
          }
        },
        () => {}
      );

      setIsScanning(true);
    } catch (err: any) {
      const msg = err?.message || "Failed to start camera";
      onError?.(msg);
    }
  }, [onScan, onError, continuous, stopScanning]);

  useEffect(() => {
    return () => {
      stopScanning();
    };
  }, [stopScanning]);

  const clearScannedHistory = () => {
    scannedSetRef.current.clear();
    setLastScanned(null);
  };

  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="font-medium text-gray-900 dark:text-white flex items-center gap-2">
          <Camera className="w-4 h-4" />
          Barcode Scanner
        </h4>
        <div className="flex gap-2">
          {continuous && scannedSetRef.current.size > 0 && (
            <Button variant="ghost" size="sm" onClick={clearScannedHistory}>
              Clear ({scannedSetRef.current.size})
            </Button>
          )}
          <Button
            variant={isScanning ? "destructive" : "default"}
            size="sm"
            onClick={isScanning ? stopScanning : startScanning}
          >
            {isScanning ? (
              <>
                <CameraOff className="w-4 h-4 mr-1" />
                Stop
              </>
            ) : (
              <>
                <Camera className="w-4 h-4 mr-1" />
                Start Scan
              </>
            )}
          </Button>
        </div>
      </div>

      <div
        ref={containerRef}
        className="relative overflow-hidden rounded-lg bg-black"
        style={{ minHeight: isScanning ? 250 : 0 }}
      >
        <div id="barcode-scanner-region" />
      </div>

      {lastScanned && (
        <div className="flex items-center gap-2 p-2 bg-green-50 dark:bg-green-900/20 rounded-lg">
          <Volume2 className="w-4 h-4 text-green-600" />
          <span className="text-sm text-green-700 dark:text-green-300">
            Last scanned: <strong>{lastScanned}</strong>
          </span>
        </div>
      )}
    </Card>
  );
}
