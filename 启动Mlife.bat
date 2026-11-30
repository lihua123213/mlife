@echo off
setlocal
set "PROJ=%~dp0"
set "URL=http://localhost:5179/"

cd /d "%PROJ%" || goto :nomove

where node >nul 2>nul || goto :nonode

if not exist "node_modules" (
  echo 首次运行，正在安装依赖，请耐心等待……
  call npm ci || goto :nobuild
)

echo 正在构建生产版本，请稍候……
call npm run build || goto :nobuild

rem Something already listening on 5179? Then just open the page.
call :listening && goto :open

echo 正在启动预览服务，运行后请保留此窗口……
start "Mlife-预览服务" cmd /k "cd /d "%PROJ%" && npm run preview -- --strictPort & pause"

set /a TRY=0
:poll
set /a TRY+=1
if %TRY% gtr 45 goto :slow
ping -n 2 127.0.0.1 >nul
call :listening && goto :open
goto :poll

:open
echo 正在打开 Edge %URL%
set "EDGE=%ProgramFiles(x86)%/Microsoft/Edge/Application/msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%/Microsoft/Edge/Application/msedge.exe"
if exist "%EDGE%" ( start "" "%EDGE%" "%URL%" ) else ( start "" "%URL%" )
echo.
echo 进入游戏后点击画面即可使用键盘。
echo WASD 移动 / Shift 跑 / 鼠标转向 / V 切换视角 / H 帮助 / Esc 退出
echo 关闭游戏时，回到预览服务窗口按 Ctrl+C 停止。
echo.
pause
exit /b 0

rem ---- helper: true when 5179 is serving the Mlife build ----
:listening
netstat -ano | findstr /r /c:":5179 .*LISTENING" >nul || exit /b 1
powershell -NoProfile -Command "try{$c=(Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 http://localhost:5179/).Content; if($c -is [byte[]]){$c=[Text.Encoding]::UTF8.GetString($c)}; $c.Contains('<title>Mlife</title>')}catch{$false}" | findstr /i True >nul
exit /b %errorlevel%

:slow
echo 预览服务 45 秒内没有响应，请查看“Mlife-预览服务”窗口中的错误信息。
pause
exit /b 1

:nonode
echo 系统中没有 Node.js，请先安装 Node.js。
pause
exit /b 1

:nobuild
echo 安装或构建失败，请查看上方错误信息。
pause
exit /b 1

:nomove
echo 找不到项目文件夹，请确认“启动Mlife.bat”仍在项目目录中。
pause
exit /b 1
