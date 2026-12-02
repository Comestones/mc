import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { BlockEditor } from '../components/editor/BlockEditor';
import { setWorkspaceAccess, type WorkspaceAccess } from '../auth/workspaceAccess';

const session: WorkspaceAccess = { base:'https://workspace.test', workspaceId:'w1', userId:'u1', accessToken:'test',
  refreshContents: async () => {}, tokenForRoom: async () => 'test' };
const png = new Uint8Array([137,80,78,71,13,10,26,10]);
const block = { id:'b1', type:'paragraph' as const, content:'正文' };

beforeEach(() => {
  vi.stubGlobal('File',NodeFile); vi.stubGlobal('Blob',NodeBlob);
  vi.stubGlobal('URL',class extends URL { static createObjectURL() { return 'blob:preview'; } static revokeObjectURL() {} });
  setWorkspaceAccess(session);
});
afterEach(() => { cleanup(); setWorkspaceAccess(null); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('粘贴图片创建可缩放的图片块，以文件选择器插入其他附件', async () => {
  const change = vi.fn();
  const file = new File([png], '截图.png', {type:'image/png'});
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    if (init.method !== 'POST') return new Response(png);
    const uploaded = init.body as File;
    return Response.json({id:uploaded === file ? 'img' : 'pdf', name:uploaded.name, size:uploaded.size, contentType:uploaded.type});
  }));
  render(<BlockEditor initialBlocks={[block]} onChange={change} />);
  fireEvent.paste(screen.getByText('正文'), { clipboardData:{ files:[file] } });
  const thumb = await screen.findByRole('button',{name:'预览图片 截图.png'});
  await waitFor(() => expect(thumb.querySelector('img')).toHaveAttribute('src','blob:preview'));
  const handle = screen.getByRole('button',{name:'调整图片宽度'});
  fireEvent.keyDown(handle,{key:'ArrowRight'});
  expect(change.mock.lastCall?.[0][1]).toMatchObject({type:'image',properties:{attachmentId:'img',width:576}});
  const dialog = document.querySelector('dialog')!;
  dialog.showModal = vi.fn(); dialog.close = vi.fn();
  fireEvent.click(thumb);
  expect(dialog.showModal).toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('插入附件'),{target:{files:[new File(['%PDF'], '手册.pdf',{type:'application/pdf'})]}});
  await screen.findByRole('button',{name:'下载 手册.pdf'});
  expect(change.mock.lastCall?.[0][2]).toMatchObject({type:'file',properties:{attachmentId:'pdf',name:'手册.pdf',size:4}});
});

it('上传期间切换账户时不把原附件写入新账户', async () => {
  const change = vi.fn(), file = new File(['bytes'],'doc.pdf',{type:'application/pdf'});
  let finish!: (response: Response) => void;
  const fetcher = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  vi.stubGlobal('fetch',fetcher);
  render(<BlockEditor initialBlocks={[block]} onChange={change} />);
  fireEvent.drop(screen.getByText('正文'),{ dataTransfer:{files:[file]} });
  expect(fetcher).toHaveBeenCalledTimes(1);
  setWorkspaceAccess({...session,userId:'u2'});
  finish(Response.json({id:'asset',name:file.name,size:file.size,contentType:file.type}));
  await screen.findByText('工作区已切换，请重新操作。');
  expect(change).not.toHaveBeenCalled();
});
