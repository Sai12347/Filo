import React, { useEffect, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { fetchDocumentImageUrl, type ApiClientConfig } from '../api/client';

interface DocumentImageProps {
  apiConfig: ApiClientConfig;
  docId: number;
  alt: string;
  className?: string;
}

export const DocumentImage: React.FC<DocumentImageProps> = ({
  apiConfig,
  docId,
  alt,
  className = 'w-full h-full object-cover',
}) => {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    fetchDocumentImageUrl(apiConfig, docId)
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [apiConfig, docId]);

  if (failed) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#EEF2F8] text-[#64748B]">
        <ImageIcon className="w-5 h-5" />
      </div>
    );
  }

  if (!src) {
    return <div className="w-full h-full bg-[#E2E8F0] animate-pulse" aria-hidden="true" />;
  }

  return (
    <img
      src={src}
      alt={alt}
      onError={() => setFailed(true)}
      className={className}
    />
  );
};
