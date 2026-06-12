import * as React from 'react';
import {
  Wifi,
  Copy,
  Check,
  ArrowRight,
  Monitor,
  Smartphone,
  AlertCircle,
  QrCode,
  ClipboardPaste,
  RefreshCw,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/utils';
import type { SignalingData } from '@/sync/webrtc';
import { getDeviceName, setDeviceName } from '@/sync/utils';
import type { PeerDevice } from '@/sync/types';

type PairingStep = 'select_role' | 'host_waiting' | 'host_show_offer' | 'client_paste_offer' | 'client_show_answer' | 'host_paste_answer' | 'connected';

export interface DevicePairingProps {
  isConnected: boolean;
  peerDevice: PeerDevice | null;
  onHostCreateOffer: () => Promise<SignalingData>;
  onClientAcceptOffer: (offer: string) => Promise<SignalingData>;
  onHostAcceptAnswer: (answer: string) => Promise<void>;
  onCancel: () => void;
  onRestart: () => void;
  className?: string;
}

export const DevicePairing: React.FC<DevicePairingProps> = ({
  isConnected,
  peerDevice,
  onHostCreateOffer,
  onClientAcceptOffer,
  onHostAcceptAnswer,
  onCancel,
  onRestart,
  className,
}) => {
  const [step, setStep] = React.useState<PairingStep>('select_role');
  const [localDeviceName, setLocalDeviceName] = React.useState(getDeviceName());
  const [isEditingName, setIsEditingName] = React.useState(false);
  const [offerData, setOfferData] = React.useState<string>('');
  const [answerData, setAnswerData] = React.useState<string>('');
  const [pasteOffer, setPasteOffer] = React.useState('');
  const [pasteAnswer, setPasteAnswer] = React.useState('');
  const [copied, setCopied] = React.useState(false);
  const [isProcessing, setIsProcessing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (isConnected && peerDevice) {
      setStep('connected');
    }
  }, [isConnected, peerDevice]);

  const handleSaveDeviceName = () => {
    if (localDeviceName.trim()) {
      setDeviceName(localDeviceName.trim());
      setIsEditingName(false);
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      console.error('Copy failed:', e);
    }
  };

  const handleCreateOffer = async () => {
    setIsProcessing(true);
    setError(null);
    try {
      const data = await onHostCreateOffer();
      setOfferData(data.data);
      setStep('host_show_offer');
    } catch (e) {
      setError(e instanceof Error ? e.message : '创建连接失败');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleAcceptOffer = async () => {
    if (!pasteOffer.trim()) {
      setError('请粘贴对方提供的连接码');
      return;
    }
    setIsProcessing(true);
    setError(null);
    try {
      const data = await onClientAcceptOffer(pasteOffer.trim());
      setAnswerData(data.data);
      setStep('client_show_answer');
    } catch (e) {
      setError(e instanceof Error ? e.message : '连接失败，请检查连接码是否正确');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleAcceptAnswer = async () => {
    if (!pasteAnswer.trim()) {
      setError('请粘贴对方提供的应答码');
      return;
    }
    setIsProcessing(true);
    setError(null);
    try {
      await onHostAcceptAnswer(pasteAnswer.trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : '连接失败，请检查应答码是否正确');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReset = () => {
    setStep('select_role');
    setOfferData('');
    setAnswerData('');
    setPasteOffer('');
    setPasteAnswer('');
    setError(null);
    onRestart();
  };

  const renderStepSelectRole = () => (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => setStep('host_waiting')}
          className={cn(
            'group relative p-6 rounded-xl border-2 border-slate-200 bg-white',
            'hover:border-primary hover:bg-primary/5 transition-all duration-200',
            'text-left',
          )}
        >
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
            <Monitor className="w-6 h-6 text-primary" />
          </div>
          <div className="min-w-0 flex-1">
            <h4 className="font-semibold text-slate-900">创建连接</h4>
            <p className="mt-1 text-sm text-slate-500">
              本机作为主机，生成连接码让对方设备扫码或复制连接码
            </p>
          </div>
            <ArrowRight className="w-5 h-5 text-slate-300 group-hover:text-primary transition-colors shrink-0" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStep('client_paste_offer')}
          className={cn(
            'group relative p-6 rounded-xl border-2 border-slate-200 bg-white',
            'hover:border-primary hover:bg-primary/5 transition-all duration-200',
            'text-left',
          )}
        >
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-xl bg-accent/10 flex items-center justify-center shrink-0">
              <Smartphone className="w-6 h-6 text-accent" />
            </div>
            <div className="min-w-0 flex-1">
              <h4 className="font-semibold text-slate-900">加入连接</h4>
              <p className="mt-1 text-sm text-slate-500">
                粘贴对方设备提供的连接码，加入已有连接
              </p>
            </div>
            <ArrowRight className="w-5 h-5 text-slate-300 group-hover:text-accent transition-colors shrink-0" />
          </div>
        </button>
      </div>
    </div>
  );

  const renderStepHostWaiting = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-center py-4">
        <Badge variant="primary" size="md" className="gap-1.5">
          <Wifi className="w-3 h-3" />
          主机模式
        </Badge>
      </div>
      <p className="text-center text-sm text-slate-500">
        点击下方按钮生成连接码，将连接码提供给对方设备
      </p>
      <div className="flex justify-center gap-3">
        <Button
          variant="primary"
          onClick={handleCreateOffer}
          loading={isProcessing}
          icon={<QrCode className="w-4 h-4" />}
        >
          生成连接码
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          取消
        </Button>
      </div>
    </div>
  );

  const renderStepHostShowOffer = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-center">
      <Badge variant="primary" size="md" className="gap-1.5">
        <Check className="w-3 h-3" />
        主机模式
      </Badge>
    </div>
      <p className="text-center text-sm text-slate-500">
        将以下连接码复制并发送给对方设备，对方输入后会生成应答码
      </p>
      <div className="relative">
        <textarea
          readOnly
          value={offerData}
          className="w-full h-32 p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg resize-none"
        />
        <button
          type="button"
          onClick={() => handleCopy(offerData)}
          className={cn(
            'absolute top-2 right-2 p-2 rounded-lg transition-colors',
            copied ? 'bg-green-100 text-green-600' : 'bg-white text-slate-500 hover:bg-slate-100',
          )}
        >
          {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
        </button>
      </div>
      <div className="border-t border-slate-100 pt-4">
        <p className="text-sm font-medium text-slate-700 mb-2">
          粘贴对方的应答码
        </p>
        <textarea
          value={pasteAnswer}
          onChange={(e) => setPasteAnswer(e.target.value)}
          placeholder="在此粘贴对方返回的应答码..."
          className="w-full h-24 p-3 text-xs font-mono border border-slate-200 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary"
        />
      </div>
      <div className="flex justify-center gap-3">
        <Button
          variant="primary"
          onClick={handleAcceptAnswer}
          loading={isProcessing}
          icon={<ClipboardPaste className="w-4 h-4" />}
        >
          确认连接
        </Button>
        <Button variant="secondary" onClick={handleReset} icon={<RefreshCw className="w-4 h-4" />}>
          重新开始
        </Button>
      </div>
    </div>
  );

  const renderStepClientPasteOffer = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-center">
      <Badge variant="accent" size="md" className="gap-1.5">
        <Smartphone className="w-3 h-3" />
        客户端模式
      </Badge>
    </div>
      <p className="text-center text-sm text-slate-500">
        粘贴对方设备提供的连接码
      </p>
      <textarea
        value={pasteOffer}
        onChange={(e) => setPasteOffer(e.target.value)}
        placeholder="在此粘贴连接码..."
        className="w-full h-32 p-3 text-xs font-mono border border-slate-200 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary"
      />
      <div className="flex justify-center gap-3">
        <Button
          variant="primary"
          onClick={handleAcceptOffer}
          loading={isProcessing}
          icon={<ClipboardPaste className="w-4 h-4" />}
        >
          生成应答码
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          取消
        </Button>
      </div>
    </div>
  );

  const renderStepClientShowAnswer = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-center">
        <Badge variant="accent" size="md" className="gap-1.5">
        <Check className="w-3 h-3" />
        客户端模式
      </Badge>
    </div>
      <p className="text-center text-sm text-slate-500">
        将以下应答码复制并发送给对方设备以完成连接
      </p>
      <div className="relative">
        <textarea
          readOnly
          value={answerData}
          className="w-full h-32 p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg resize-none"
        />
        <button
          type="button"
          onClick={() => handleCopy(answerData)}
          className={cn(
            'absolute top-2 right-2 p-2 rounded-lg transition-colors',
            copied ? 'bg-green-100 text-green-600' : 'bg-white text-slate-500 hover:bg-slate-100',
          )}
        >
          {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
        </button>
      </div>
      <p className="text-center text-sm text-slate-500">
        等待对方确认连接...
      </p>
      <div className="flex justify-center">
        <Button variant="secondary" onClick={handleReset} icon={<RefreshCw className="w-4 h-4" />}>
          重新开始
        </Button>
      </div>
    </div>
  );

  const renderStepConnected = () => (
    <div className="space-y-4 text-center">
      <div className="flex items-center justify-center w-16 h-16 mx-auto rounded-full bg-green-100">
        <Check className="w-8 h-8 text-green-600" />
      </div>
      <h3 className="text-lg font-semibold text-slate-900">
        连接成功
      </h3>
      <p className="text-sm text-slate-500">
        已连接到 <span className="font-medium text-slate-700">{peerDevice?.name}</span>
      </p>
    </div>
  );

  return (
    <Card className={className}>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Wifi className="w-5 h-5 text-primary" />
              设备连接
            </CardTitle>
            <CardDescription>
              {isConnected
                ? '与对方设备在同一局域网内建立安全连接'
                : '在两台设备分别作为主机或客户端建立连接'}
            </CardDescription>
          </div>
          {isEditingName ? (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={localDeviceName}
                onChange={(e) => setLocalDeviceName(e.target.value)}
                className="w-32 px-2 py-1 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveDeviceName();
                }}
              />
              <Button variant="primary" size="sm" onClick={handleSaveDeviceName}>
                保存
              </Button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setIsEditingName(true)}
              className="text-sm text-slate-500 hover:text-slate-700 hover:bg-slate-100 px-3 py-1 rounded-lg transition-colors"
            >
              本机: {localDeviceName}
            </button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
            <span className="text-sm text-red-600">{error}</span>
          </div>
        )}
        {step === 'select_role' && renderStepSelectRole()}
        {step === 'host_waiting' && renderStepHostWaiting()}
        {step === 'host_show_offer' && renderStepHostShowOffer()}
        {step === 'client_paste_offer' && renderStepClientPasteOffer()}
        {step === 'client_show_answer' && renderStepClientShowAnswer()}
        {step === 'connected' && renderStepConnected()}
      </CardContent>
    </Card>
  );
};

DevicePairing.displayName = 'DevicePairing';

export default DevicePairing;
