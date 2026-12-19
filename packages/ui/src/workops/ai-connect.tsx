'use client';

import { Button } from '@workops/ui/components/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@workops/ui/components/dialog';
import { CheckIcon, CopyIcon, ExternalLinkIcon, XIcon } from 'lucide-react';
import { useState } from 'react';

// AI の画面に出す、接続の名前です。
const name = 'Workops Suite';

// コピーのボタンです。押すと文字をコピーし、ダイアログを閉じるまで「コピーしました」と表示します。
function CopyButton({ text, variant }: { text: string; variant: 'ghost' | 'outline' }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant={variant}
      size="sm"
      onClick={() => {
        navigator.clipboard.writeText(text).then(() => setCopied(true), console.error);
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
      {copied ? 'コピーしました' : 'コピー'}
    </Button>
  );
}

// 等幅の文字で、URL やコマンドを表示する帯です。読む値なので、入力欄の形にはしません。
const codeClass = 'rounded-sm bg-muted font-[Consolas,ui-monospace,monospace] text-[13px] leading-5 break-all';

// 利用者が自分の AI に WorkOps をつなぐ手順のダイアログです。ユーザーメニューの「AI と連携」から開きます。
// Claude は追加の画面を入力済みで開き、ChatGPT は URL をコピーしてプラグインの画面を開き、Claude Code と Codex は追加のコマンドをコピーします。
export function AiConnect({ url, open, onOpenChange }: { url: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const claudeUrl = `https://claude.ai/customize/connectors?${new URLSearchParams({ modal: 'add-custom-connector', connectorName: name, connectorUrl: url })}`;
  const clients = [
    {
      name: 'Claude',
      note: '追加の画面が入力済みで開きます。「追加」を押してサインインします。',
      action: (
        <Button variant="outline" size="sm" asChild>
          <a href={claudeUrl} target="_blank" rel="noreferrer" className="text-foreground no-underline">
            Claude に追加
            <ExternalLinkIcon />
          </a>
        </Button>
      ),
    },
    {
      name: 'ChatGPT',
      note: 'URL をコピーして、プラグインの画面を開きます。「追加」→「カスタム MCP サーバーを追加」に URL を貼り、「OAuth の詳細設定」で登録方法を「動的クライアント登録（DCR）」、基本スコープを下の値にします。作成から30秒ほど待ってから進み、サインインします。',
      // ChatGPT は登録の要求にスコープを送らないため、基本スコープに Gateway の2つのスコープを入れてもらいます。
      scope: `${url}/invoke ${url}/write`,
      action: (
        <Button variant="outline" size="sm" asChild>
          <a
            href="https://chatgpt.com/plugins"
            target="_blank"
            rel="noreferrer"
            className="text-foreground no-underline"
            onClick={() => {
              navigator.clipboard.writeText(url).catch(console.error);
            }}
          >
            URL をコピーして開く
            <ExternalLinkIcon />
          </a>
        </Button>
      ),
    },
    {
      name: 'Claude Code',
      note: '端末で実行し、/mcp からサインインします。',
      command: `claude mcp add --transport http workops ${url}`,
    },
    {
      name: 'Codex',
      note: '端末で実行し、表示に従ってサインインします。',
      command: `codex mcp add workops --url ${url}`,
    },
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 rounded-md p-6 sm:max-w-[600px]" showCloseButton={false}>
        <DialogHeader>
          <div className="flex items-center justify-between">
            <DialogTitle className="text-lg leading-7 font-bold">AI と連携</DialogTitle>
            <DialogClose asChild>
              <Button variant="ghost" size="icon-sm">
                <XIcon />
                <span className="sr-only">閉じる</span>
              </Button>
            </DialogClose>
          </div>
          <DialogDescription className="text-[15px] leading-6 text-foreground">
            Claude・ChatGPT などの AI から、資産と申請を検索・操作できます。AI に WorkOps を追加し、WorkOps のアカウントでサインインします。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1">
          <span className="text-sm">接続先の URL</span>
          <div className={`flex items-center gap-2 py-1 pr-1 pl-3 ${codeClass}`}>
            <code className="flex-1 text-sm">{url}</code>
            <CopyButton text={url} variant="ghost" />
          </div>
        </div>
        <ul className="border-t">
          {clients.map((client) => (
            <li key={client.name} className="grid gap-2 border-b py-3">
              <div className="flex items-start gap-4">
                <div className="grid flex-1 gap-1">
                  <span className="text-[15px]">{client.name}</span>
                  <span className="text-[13px] leading-5 text-muted-foreground">{client.note}</span>
                </div>
                {client.command === undefined ? client.action : <CopyButton text={client.command} variant="outline" />}
              </div>
              {/* コマンドは、行の全幅に表示します。 */}
              {client.command !== undefined && <code className={`block px-3 py-2 ${codeClass}`}>{client.command}</code>}
              {/* 画面に入れてもらう値は、URL と同じ帯にコピーのボタンを添えて表示します。 */}
              {client.scope !== undefined && (
                <div className={`flex items-center gap-2 py-1 pr-1 pl-3 ${codeClass}`}>
                  <code className="flex-1">{client.scope}</code>
                  <CopyButton text={client.scope} variant="ghost" />
                </div>
              )}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
