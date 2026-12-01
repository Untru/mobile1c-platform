@echo off
echo Запуск опубликованной базы 1С 8.3.27 (Демо Приёмка ТСД) на порту 8314...
echo URL базы для 1С: http://localhost:8314/demo_receipt
echo URL для ТСД:     http://192.168.1.81:8314/demo_receipt/hs/mobile_platform/v1
"C:\xampp\apache\bin\httpd.exe" -f "%~dp0demo-receipt-srv\httpd.conf"
