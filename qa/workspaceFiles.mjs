import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';

async function downloaded(page, action) {
  const [file] = await Promise.all([page.waitForEvent('download'), action()]);
  return { name:file.suggestedFilename(), bytes: await readFile(await file.path()) };
}
const button = (page,name) => page.getByRole('button',{name,exact:true});
const selectFile = (page,name,file) => page.locator('input[type=file]').and(page.getByLabel(name,{exact:true})).setInputFiles(file);
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4P8EDAARpAdhFbQd4AAAAAElFTkSuQmCC','base64');
async function deliverFile(page, eventType, file) {
  await page.locator('[data-file-editor]').first().evaluate((editor,{eventType,name,mimeType,bytes}) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)],name,{type:mimeType}));
    const event = eventType === 'drop'
      ? new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer})
      : new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:transfer});
    editor.dispatchEvent(event);
  },{eventType,name:file.name,mimeType:file.mimeType,bytes:Array.from(file.buffer)});
}
function archive(bytes) {
  const values = unzipSync(bytes);
  assert.ok(values['workspace.json'], 'zip should include workspace.json');
  return values;
}
export async function verifyWorkspaceFiles(owner, member, suffix) {
  const file = { name:'手册-' + suffix + '.pdf', mimeType:'application/pdf', buffer:Buffer.from('%PDF-1.4\nmc-release-' + suffix + '\n%%EOF') };
  await deliverFile(owner,'drop',file);
  await member.getByText(file.name,{exact:true}).first().waitFor();
  const copy = await downloaded(member,()=>button(member,'下载 '+file.name).click());
  assert.deepEqual(copy.bytes,file.buffer);
  console.log('PASS MinIO 上传、受邀成员下载，文件字节一致');

  const imageName = '粘贴图-' + suffix + '.png';
  await deliverFile(owner,'paste',{name:imageName,mimeType:'image/png',buffer:pixel});
  const preview = button(member,'预览图片 ' + imageName);
  await preview.click();
  await member.getByRole('dialog',{name:imageName}).waitFor();
  await button(member,'关闭预览').click();
  const handle = button(owner,'调整图片宽度');
  const oldWidth = await handle.evaluate(el=>parseInt(el.parentElement.style.width,10));
  await handle.scrollIntoViewIfNeeded();
  const rect = await handle.boundingBox();
  await owner.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
  await owner.mouse.down(); await owner.mouse.move(rect.x+rect.width/2-80,rect.y+rect.height/2,{steps:8}); await owner.mouse.up();
  const newWidth = await handle.evaluate(el=>parseInt(el.parentElement.style.width,10));
  assert.ok(newWidth < oldWidth);
  await member.waitForFunction(width=>parseInt(document.querySelector('[aria-label="调整图片宽度"]').parentElement.style.width,10)===width,newWidth);
  console.log('PASS 拖入 PDF、粘贴图片、灯箱与跨会话拖动缩放');
  await button(owner,'添加封面').click();
  await button(owner,'晨雾山脊').click();
  await owner.getByAltText('页面封面').waitFor();
  await button(owner,'更换封面').click();
  await selectFile(owner,'上传封面图片',{name:'封面.png',mimeType:'image/png',buffer:pixel});
  await owner.waitForFunction(()=>document.querySelector('img[alt="页面封面"]')?.src.startsWith('blob:'));
  await member.bringToFront();
  await member.waitForFunction(()=>document.querySelector('img[alt="页面封面"]')?.src.startsWith('blob:'),null,{timeout:35000});
  console.log('PASS 选择预设和上传封面，第二个会话读回私有图片');

  const openMenu = async () => {
    const summary = owner.getByText('导入与导出',{exact:true});
    if (!await summary.evaluate(el => !!el.closest('details')?.open)) await summary.click();
  };
  await openMenu();
  const md = await downloaded(owner,()=>button(owner,'导出页面 Markdown').click());
  assert.ok(md.name.endsWith('.zip'));
  assert.ok(Object.keys(unzipSync(md.bytes)).some(name=>name.endsWith('.md')));
  await openMenu();
  const firstBackup = await downloaded(owner,()=>button(owner,'备份工作区 ZIP').click());
  const entries = archive(firstBackup.bytes);
  assert.ok(Object.entries(entries).some(([key,value])=>key.startsWith('assets/') && Buffer.from(value).equals(file.buffer)));
  assert.ok(Object.entries(entries).some(([key,value])=>key.startsWith('assets/') && Buffer.from(value).equals(pixel)));
  console.log('PASS Markdown 资源包和工作区备份包含原始附件及封面');
  const uniqueCell = '记录-' + suffix;
  await openMenu();
  await selectFile(owner,'导入 Markdown 或 CSV',{name:'表格.csv',mimeType:'text/csv',buffer:Buffer.from('名称,状态\n' + uniqueCell + ',完成\n')});
  await owner.getByText(uniqueCell,{exact:true}).first().waitFor();
  await member.getByText('表格',{exact:true}).first().waitFor({timeout:35000});
  await member.getByText('表格',{exact:true}).first().click();
  await member.getByText(uniqueCell,{exact:true}).first().waitFor();
  console.log('PASS CSV 转多维数据库，成员读取同一行');
  const imported = '导入段落-' + suffix;
  await openMenu();
  await selectFile(owner,'导入 Markdown 或 CSV',{name:'笔记.md',mimeType:'text/markdown',buffer:Buffer.from('# 新笔记\n\n' + imported)});
  await owner.getByText(imported,{exact:true}).first().waitFor();
  console.log('PASS Markdown 文件导入为可编辑页面');
  // Export from the other account, including the new Markdown page that it has never opened.
  const memberMenu = member.getByText('导入与导出',{exact:true});
  if (!await memberMenu.evaluate(el => !!el.closest('details')?.open)) await memberMenu.click();
  const finalArchive = archive((await downloaded(member,()=>button(member,'备份工作区 ZIP').click())).bytes);
  const snapshot = JSON.parse(Buffer.from(finalArchive['workspace.json']).toString('utf8'));
  assert.ok(Object.values(snapshot.documents).some(page=>page.blocks.some(block=>block.content === imported)));
  assert.ok(Object.values(snapshot.databases).some(db=>Object.values(db.rows).some(row=>Object.values(row.cells).includes(uniqueCell))));
  console.log('PASS 成员跨页面备份包含未打开的文档正文与数据库行');
}
