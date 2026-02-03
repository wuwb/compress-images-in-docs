#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const sharp = require('sharp');
const AdmZip = require('adm-zip');

// ====== 配置参数 (按需修改) ======
const SOURCE_DIR = '/Users/wuwenbin/Desktop/compress/activity'; // 替换为你的文件夹路径
const OUTPUT_DIR = path.join(__dirname, 'compressed_docs'); // 处理后的文件存放位置
const FINAL_ARCHIVE = path.join(__dirname, 'final_compressed.7z'); // 最终7z文件

// 压缩质量 (70-85平衡画质/体积，<70会明显模糊)
const JPEG_QUALITY = 30; 
const PNG_COMPRESSION_LEVEL = 5; // 无损压缩级别 (0-9)

// ====== 核心处理函数 ======
function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

async function compressDocxImages(docxPath, outputDir) {
  const fileName = path.basename(docxPath);
  const tempDir = path.join(OUTPUT_DIR, 'temp', fileName.replace('.docx', ''));
  
  try {
    // 1. 解压docx (本质是zip包)
    ensureDir(tempDir);
    const zip = new AdmZip(docxPath);
    zip.extractAllTo(tempDir, true);

    // 2. 压缩media/目录下的图片
    const mediaDir = path.join(tempDir, 'word', 'media');
    if (fs.existsSync(mediaDir)) {
      const images = fs.readdirSync(mediaDir).filter(f => 
        /\.(jpe?g|png)$/i.test(f)
      );

      for (const img of images) {
        const imgPath = path.join(mediaDir, img);
        try {
          let compressed;
          
          if (/\.jpe?g$/i.test(img)) {
            // JPEG: 调整质量 + 移除元数据
            compressed = sharp(imgPath)
              .jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
              .withMetadata({ orientation: 1 }); // 重置EXIF
          } else if (/\.png$/i.test(img)) {
            // PNG: 无损优化 + 调色板压缩
            compressed = sharp(imgPath)
              .png({ compressionLevel: PNG_COMPRESSION_LEVEL, palette: true });
          }
          
          // 仅当压缩后体积变小才覆盖
          const originalSize = fs.statSync(imgPath).size;
          const newPath = imgPath + '.tmp';
          await compressed.toFile(newPath);
          
          if (fs.statSync(newPath).size < originalSize) {
            fs.renameSync(newPath, imgPath);
            console.log(`✓ Optimized ${img} in ${fileName} (saved ${Math.round((1 - fs.statSync(imgPath).size/originalSize)*100)}%)`);
          } else {
            fs.unlinkSync(newPath);
          }
        } catch (err) {
          console.warn(`⚠️ Skip ${img} in ${fileName}:`, err.message);
        }
      }
    }

    // 3. 重新打包为docx
    const newZip = new AdmZip();
    newZip.addLocalFolder(tempDir);
    const outputPath = path.join(outputDir, fileName);
    newZip.writeZip(outputPath);
    console.log(`✅ Processed: ${fileName} → ${Math.round(fs.statSync(outputPath).size/1024)}KB`);
    
  } finally {
    // 清理临时文件
    if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

// ====== 主流程 ======
async function main() {
  console.log('🚀 Starting compression process...');
  
  // 1. 创建输出目录
  ensureDir(OUTPUT_DIR);
  
  // 2. 获取所有docx文件
  const files = fs.readdirSync(SOURCE_DIR)
    .filter(f => f.toLowerCase().endsWith('.docx'))
    .map(f => path.join(SOURCE_DIR, f));
  
  console.log(`📁 Found ${files.length} docx files`);
  
  // 3. 逐个处理文档
  for (const file of files) {
    await compressDocxImages(file, OUTPUT_DIR);
  }
  
  // 4. 用macOS内置7z高压缩打包 (比Node库效率高10倍)
  console.log('\n📦 Creating final archive...');
  
  // 检查是否安装p7zip (Homebrew)
  try {
    execSync('which 7za', { stdio: 'ignore' });
  } catch (e) {
    console.error('❌ 7z not found! Install with: brew install p7zip');
    process.exit(1);
  }
  
  // 执行7z命令 (使用LZMA2算法+大字典)
  const result = spawnSync('7za', [
    'a',                     // 添加文件
    '-t7z',                  // 7z格式
    `-mx=9`,                 // 极限压缩级别
    `-m0=lzma2:d=64m:fb=273`, // 关键参数: 64MB字典, 273单词大小
    '-ms=on',                // 固实压缩
    FINAL_ARCHIVE,
    `${OUTPUT_DIR}/*`
  ], { stdio: 'inherit' });
  
  if (result.status !== 0) {
    console.error('❌ Compression failed!');
    process.exit(1);
  }
  
  // 5. 显示结果
  const finalSize = fs.statSync(FINAL_ARCHIVE).size;
  const originalSize = files.reduce((sum, f) => sum + fs.statSync(f).size, 0);
  
  console.log('\n✨ SUCCESS!');
  console.log(`Original size: ${(originalSize/1024/1024).toFixed(1)} MB`);
  console.log(`Final size: ${(finalSize/1024/1024).toFixed(1)} MB`);
  console.log(`Compression ratio: ${Math.round((1 - finalSize/originalSize)*100)}%`);
  console.log(`Output: ${FINAL_ARCHIVE}`);
  
  // 6. (可选) 清理临时文件
  fs.rmSync(OUTPUT_DIR, { recursive: true, force: true });
}

// ====== 启动 ======
main().catch(err => {
  console.error('🔥 FATAL ERROR:', err);
  process.exit(1);
});
