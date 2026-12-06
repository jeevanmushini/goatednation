'use client';

import React, { useState, useRef } from 'react';
import Image from 'next/image';
import {
  Upload,
  Link as LinkIcon,
  FolderOpen,
  X,
  Loader2,
  CheckCircle,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Plus,
} from 'lucide-react';
import { useCmsStore } from '../../lib/cms/cmsStore';
import {
  uploadAdminImageFile,
  formatMediaDisplayLabel,
  MediaCategory,
} from '../../lib/utils/mediaUpload';

interface ProductImagesManagerProps {
  images: string[];
  onChange: (images: string[]) => void;
  category?: MediaCategory;
}

const IMAGE_EXT_REGEX = /\.(png|jpe?g|webp|avif|gif|svg)$/i;

function extractImageFiles(dataTransfer: DataTransfer): File[] {
  const collected: File[] = [];
  if (dataTransfer.files && dataTransfer.files.length > 0) {
    for (const f of Array.from(dataTransfer.files)) {
      if (f.type.startsWith('image/') || IMAGE_EXT_REGEX.test(f.name)) {
        collected.push(f);
      }
    }
  } else if (dataTransfer.items && dataTransfer.items.length > 0) {
    for (const item of Array.from(dataTransfer.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f && (f.type.startsWith('image/') || IMAGE_EXT_REGEX.test(f.name))) {
          collected.push(f);
        }
      }
    }
  }
  return collected;
}

/**
 * Ordered multi-image uploader & organizer for admin products:
 * Slot #1 is Primary Cover; slots #2+ act as hover/gallery images on product cards and pages.
 * Supports dragging multiple files onto any part of the gallery or dropzone at once.
 */
export default function ProductImagesManager({
  images,
  onChange,
  category = 'products',
}: ProductImagesManagerProps) {
  const { media, addMedia } = useCmsStore();

  const [mode, setMode] = useState<'upload' | 'url' | 'library'>('upload');
  const [urlInput, setUrlInput] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const dragDepthRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFilesUpload = async (inputFiles: FileList | File[]) => {
    const files = Array.from(inputFiles).filter(
      (f) => f.type.startsWith('image/') || IMAGE_EXT_REGEX.test(f.name)
    );
    if (files.length === 0) {
      setUploadError('Please drop or select valid image files (PNG, JPG, WebP, AVIF, GIF).');
      return;
    }

    setIsUploading(true);
    setUploadError(null);
    setUploadStatus(`Uploading ${files.length} image${files.length === 1 ? '' : 's'}...`);

    try {
      const results = await Promise.all(
        files.map(async (file) => {
          const res = await uploadAdminImageFile(file, category);
          addMedia({
            name: res.name,
            url: res.url,
            category,
            size: res.sizeLabel,
          });
          return res.url;
        })
      );

      if (results.length > 0) {
        onChange(Array.from(new Set([...images, ...results])));
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to upload one or more images.');
    } finally {
      setIsUploading(false);
      setUploadStatus('');
    }
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const files = extractImageFiles(e.dataTransfer);
    if (files.length > 0) {
      void handleFilesUpload(files);
    } else {
      setUploadError('No supported image files found in the dropped selection.');
    }
  };

  const handleAddUrl = () => {
    const clean = urlInput.trim();
    if (!clean) return;
    if (!clean.startsWith('http://') && !clean.startsWith('https://') && !clean.startsWith('/')) {
      setUploadError('Enter a valid http(s):// or / path image URL.');
      return;
    }
    setUploadError(null);
    if (!images.includes(clean)) {
      onChange([...images, clean]);
    }
    setUrlInput('');
  };

  const toggleLibraryImage = (url: string) => {
    if (images.includes(url)) {
      onChange(images.filter((img) => img !== url));
    } else {
      onChange([...images, url]);
    }
  };

  const moveImage = (idx: number, direction: -1 | 1) => {
    const target = idx + direction;
    if (target < 0 || target >= images.length) return;
    const copy = [...images];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    onChange(copy);
  };

  const removeImage = (idx: number) => {
    onChange(images.filter((_, i) => i !== idx));
  };

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`space-y-3 rounded-xl p-3 border transition-all ${
        isDragging
          ? 'border-2 border-black bg-black/5'
          : 'border-[#EAEAEA] bg-[#FCFCFC]'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <label className="text-xs font-mono text-[#555555] uppercase tracking-wider font-semibold">
            Product Images &amp; Hover Gallery ({images.length}) <span className="text-[#DC2626]">*</span>
          </label>
          <p className="text-[10px] font-mono text-[#777777]">
            Image #1 is primary cover. Images #2+ cycle on card hover &amp; appear in the product gallery.
          </p>
        </div>

        {/* Mode Selector */}
        <div className="flex items-center space-x-1 text-[10px] font-mono bg-[#F2F2F2] p-0.5 rounded-lg border border-[#E5E5E5] self-start">
          <button
            type="button"
            onClick={() => setMode('upload')}
            className={`px-2.5 py-1 rounded transition-colors flex items-center space-x-1.5 cursor-pointer ${
              mode === 'upload' ? 'bg-black text-white font-bold shadow-sm' : 'text-[#666666] hover:text-black'
            }`}
          >
            <Upload className="w-3 h-3" />
            <span>Upload / Drop</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('library')}
            className={`px-2.5 py-1 rounded transition-colors flex items-center space-x-1.5 cursor-pointer ${
              mode === 'library' ? 'bg-black text-white font-bold shadow-sm' : 'text-[#666666] hover:text-black'
            }`}
          >
            <FolderOpen className="w-3 h-3" />
            <span>Library ({media.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('url')}
            className={`px-2.5 py-1 rounded transition-colors flex items-center space-x-1.5 cursor-pointer ${
              mode === 'url' ? 'bg-black text-white font-bold shadow-sm' : 'text-[#666666] hover:text-black'
            }`}
          >
            <LinkIcon className="w-3 h-3" />
            <span>Add URL</span>
          </button>
        </div>
      </div>

      {/* Mode: MULTI-FILE DRAG & DROP / PICKER (always visible at top of section) */}
      {mode === 'upload' && (
        <div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                void handleFilesUpload(e.target.files);
              }
              if (fileInputRef.current) fileInputRef.current.value = '';
            }}
          />

          <div
            onClick={() => fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-xl p-4 flex flex-col items-center justify-center cursor-pointer transition-all ${
              isDragging
                ? 'border-black bg-black text-white'
                : 'border-[#CCCCCC] hover:border-black bg-white hover:bg-[#FAFAFA]'
            }`}
          >
            {isUploading ? (
              <div className="flex items-center space-x-2 py-2">
                <Loader2 className={`w-4 h-4 animate-spin ${isDragging ? 'text-white' : 'text-black'}`} />
                <span className="text-xs font-mono font-medium">{uploadStatus}</span>
              </div>
            ) : (
              <div className="flex items-center space-x-3 py-1">
                <div className={`p-2 rounded-lg ${isDragging ? 'bg-white/20 text-white' : 'bg-[#F0F0F0] text-black'}`}>
                  <Upload className="w-4 h-4" />
                </div>
                <div className="text-left">
                  <div className={`text-xs font-bold font-mono ${isDragging ? 'text-white' : 'text-black'}`}>
                    {isDragging
                      ? 'Drop multiple images here to upload'
                      : 'Drag multiple image files here or click to browse'}
                  </div>
                  <div className={`text-[10px] font-mono ${isDragging ? 'text-white/80' : 'text-[#777777]'}`}>
                    Supports selecting &amp; dragging multiple PNG, JPG, WebP, AVIF files at once &bull; Max 10MB each
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mode: MEDIA LIBRARY MULTI-PICKER */}
      {mode === 'library' && (
        <div className="p-3 bg-white border border-[#E5E5E5] rounded-xl max-h-52 overflow-y-auto">
          {media.length === 0 ? (
            <div className="text-center py-4 text-xs font-mono text-[#888888]">
              No media in library yet. Switch to Upload / Drop to add images.
            </div>
          ) : (
            <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
              {media.map((m) => {
                const selectedIdx = images.indexOf(m.url);
                const isSelected = selectedIdx !== -1;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => toggleLibraryImage(m.url)}
                    className={`relative aspect-square rounded-lg overflow-hidden border transition-all cursor-pointer ${
                      isSelected
                        ? 'border-black ring-2 ring-black/30'
                        : 'border-[#E0E0E0] hover:border-black'
                    }`}
                    title={m.name}
                  >
                    <Image
                      src={m.url}
                      alt={m.name}
                      fill
                      sizes="64px"
                      className="object-cover"
                      unoptimized={!m.url.startsWith('/images/')}
                    />
                    {isSelected && (
                      <div className="absolute inset-0 bg-black/45 flex items-center justify-center gap-1 text-white text-[10px] font-mono font-bold">
                        <CheckCircle className="w-3.5 h-3.5" />
                        <span>#{selectedIdx + 1}</span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Mode: ADD EXTERNAL URL */}
      {mode === 'url' && (
        <div className="flex gap-2">
          <input
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddUrl();
              }
            }}
            placeholder="Paste image URL (https://... or /images/...)"
            className="flex-1 bg-white border border-[#D0D0D0] focus:border-black focus:ring-1 focus:ring-black rounded-lg px-3 py-2 text-xs text-black outline-none font-mono"
          />
          <button
            type="button"
            onClick={handleAddUrl}
            className="px-4 py-2 rounded-lg bg-black hover:bg-neutral-800 text-white text-xs font-mono font-bold uppercase inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add</span>
          </button>
        </div>
      )}

      {/* Selected Ordered Gallery Strip */}
      {images.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 pt-1">
          {images.map((src, idx) => (
            <div
              key={`${src}-${idx}`}
              className={`group relative rounded-xl overflow-hidden bg-white border ${
                idx === 0 ? 'border-2 border-black' : 'border-[#E5E5E5]'
              }`}
            >
              <div className="relative aspect-[3/4] w-full bg-[#F0F0F0]">
                <Image
                  src={src}
                  alt={`Product photo ${idx + 1}`}
                  fill
                  sizes="140px"
                  unoptimized={
                    src.startsWith('data:') ||
                    src.startsWith('/uploads/') ||
                    !src.startsWith('/images/')
                  }
                  className="object-cover"
                />
                {/* Slot Badge */}
                <span
                  className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase ${
                    idx === 0
                      ? 'bg-black text-white'
                      : 'bg-white/95 text-black border border-[#D5D5D5]'
                  }`}
                >
                  {idx === 0 ? 'Primary #1' : `Hover #${idx + 1}`}
                </span>
                {/* Remove */}
                <button
                  type="button"
                  onClick={() => removeImage(idx)}
                  title="Remove image"
                  className="absolute top-1.5 right-1.5 p-1 rounded-full bg-white/90 hover:bg-[#DC2626] text-black hover:text-white transition-colors shadow-xs cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>

              {/* Clean Footer & Reorder Controls */}
              <div className="p-1.5 flex items-center justify-between gap-1 bg-white border-t border-[#EEEEEE]">
                <span className="text-[9px] font-mono text-[#666666] truncate flex-1">
                  {formatMediaDisplayLabel(src)}
                </span>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveImage(idx, -1)}
                    title="Move earlier"
                    className="p-0.5 rounded hover:bg-[#F0F0F0] text-black disabled:opacity-25 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === images.length - 1}
                    onClick={() => moveImage(idx, 1)}
                    title="Move later"
                    className="p-0.5 rounded hover:bg-[#F0F0F0] text-black disabled:opacity-25 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {uploadError && (
        <div className="flex items-center space-x-1.5 text-xs text-[#DC2626] font-mono">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{uploadError}</span>
        </div>
      )}
    </div>
  );
}
