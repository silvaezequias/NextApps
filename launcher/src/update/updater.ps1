# Janela que fica no lugar do NextApps enquanto o instalador troca os arquivos dele.
# Recebe em NEXTAPPS_DATA um JSON com as versões, as novidades, as cores e a posição da janela.
$ErrorActionPreference = 'Stop'
$d = ConvertFrom-Json ([IO.File]::ReadAllText($env:NEXTAPPS_DATA))
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

[xml]$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="NextApps" WindowStyle="None" ResizeMode="NoResize" WindowStartupLocation="Manual" FontSize="14" UseLayoutRounding="True">
  <Grid>
    <Grid.RowDefinitions><RowDefinition Height="48"/><RowDefinition/></Grid.RowDefinitions>
    <Border x:Name="Bar" Background="Black">
      <DockPanel LastChildFill="False">
        <TextBlock x:Name="Brand" Text="NextApps" Foreground="White" FontSize="18" VerticalAlignment="Center" Margin="20,0,0,0"/>
        <Button x:Name="Close" Content="Fechar" DockPanel.Dock="Right" Visibility="Collapsed" Margin="0,8,12,8" Padding="14,0" Background="#2b2b2b" Foreground="White" BorderThickness="0"/>
      </DockPanel>
    </Border>
    <Grid Grid.Row="1" MaxWidth="560" Margin="20,48,20,20">
      <Grid.RowDefinitions><RowDefinition Height="Auto"/><RowDefinition Height="Auto"/><RowDefinition Height="Auto"/><RowDefinition/></Grid.RowDefinitions>
      <StackPanel>
        <TextBlock x:Name="Heading" Text="Atualizando o NextApps" FontSize="28" TextWrapping="Wrap"/>
        <TextBlock x:Name="Versions" FontSize="14" Margin="0,8,0,0"/>
      </StackPanel>
      <DockPanel Grid.Row="1" Margin="0,28,0,8">
        <TextBlock x:Name="Percent" DockPanel.Dock="Right" FontSize="14"/>
        <TextBlock x:Name="Stage" FontSize="14" TextWrapping="Wrap"/>
      </DockPanel>
      <Grid Grid.Row="2" x:Name="Track" Height="8"><Border x:Name="Fill" HorizontalAlignment="Left" Width="0"/></Grid>
      <ScrollViewer Grid.Row="3" Margin="0,28,0,0" VerticalScrollBarVisibility="Auto"><StackPanel x:Name="News"/></ScrollViewer>
    </Grid>
  </Grid>
</Window>
'@
$w = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $xaml))
$ui = @{}
foreach ($n in 'Bar', 'Brand', 'Close', 'Heading', 'Versions', 'Percent', 'Stage', 'Track', 'Fill', 'News') { $ui[$n] = $w.FindName($n) }

$dir = ([uri]((Split-Path $env:NEXTAPPS_DATA) + '\')).AbsoluteUri
$font = @{}
foreach ($n in 500, 600, 700) { $font[$n] = New-Object Windows.Media.FontFamily ([uri]$dir), "./#PacoteHanken$n, Segoe UI" }
$brush = @{}
foreach ($n in 'bg', 'text', 'muted', 'fill') { $brush[$n] = (New-Object Windows.Media.BrushConverter).ConvertFromString($d.colors.$n) }
$w.Background = $brush.bg; $w.Foreground = $brush.text; $w.FontFamily = $font[500]
$ui.Brand.FontFamily = $font[700]; $ui.Heading.FontFamily = $font[700]
$ui.Versions.Foreground = $brush.muted
$ui.Stage.FontFamily = $font[600]; $ui.Percent.FontFamily = $font[600]
$ui.Track.Background = $brush.fill; $ui.Fill.Background = $brush.text
$ui.Versions.Text = '{0}  →  {1}' -f $d.from, $d.version
$w.Left = $d.bounds.x; $w.Top = $d.bounds.y; $w.Width = $d.bounds.width; $w.Height = $d.bounds.height
try { $w.Icon = [Windows.Media.Imaging.BitmapFrame]::Create([uri]($dir + 'icon.png'), 'None', 'OnLoad') } catch { }

foreach ($b in $d.news) {
  $t = New-Object Windows.Controls.TextBlock
  $t.TextWrapping = 'Wrap'; $t.LineHeight = 21; $t.FontSize = 13.5; $t.Foreground = $brush.muted
  $t.Margin = New-Object Windows.Thickness 0, 0, 0, 8
  if ($b.kind -eq 'title') { $t.Foreground = $brush.text; $t.FontFamily = $font[700]; $t.Margin = New-Object Windows.Thickness 0, 8, 0, 6 }
  foreach ($r in $b.runs) {
    $run = New-Object Windows.Documents.Run $r.text
    if ($r.bold) { $run.FontFamily = $font[600]; $run.Foreground = $brush.text }
    $t.Inlines.Add($run)
  }
  if ($b.kind -eq 'item') {
    $row = New-Object Windows.Controls.DockPanel
    $row.Margin = New-Object Windows.Thickness (18 * ($b.level - 1)), 0, 0, 5
    $dot = New-Object Windows.Controls.TextBlock
    $dot.Text = '•'; $dot.Width = 18; $dot.FontSize = 13.5; $dot.LineHeight = 21; $dot.Foreground = $brush.text
    $t.Margin = New-Object Windows.Thickness 0
    [void]$row.Children.Add($dot); [void]$row.Children.Add($t)
    $t = $row
  }
  [void]$ui.News.Children.Add($t)
}

$s = @{ step = 'wait'; since = [DateTime]::Now; percent = 0; setup = $null; phase = ''; phaseSince = $null; app = $null; done = $false }
function Show-Progress([double]$value, [string]$stage) {
  if ($value -gt $s.percent) { $s.percent = $value }
  $ui.Stage.Text = $stage
  $ui.Percent.Text = '{0}%' -f [Math]::Floor($s.percent)
  $ui.Fill.Width = $ui.Track.ActualWidth * $s.percent / 100
}
function Set-Step([string]$name) { $s.step = $name; $s.since = [DateTime]::Now }
function Open-App {
  Show-Progress 100 'Abrindo o NextApps'
  try {
    $s.app = Start-Process -FilePath $d.exe -PassThru
    Set-Step 'open'
  } catch {
    Set-Step 'failed'; $s.done = $true
    $ui.Heading.Text = 'Não foi possível abrir o NextApps'
    $ui.Stage.Text = 'Baixe e instale de novo: github.com/silvaezequias/NextApps/releases'
    $ui.Percent.Text = ''; $ui.Close.Visibility = 'Visible'
  }
}

$timer = New-Object Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(250)
$timer.Add_Tick({
  $waited = ([DateTime]::Now - $s.since).TotalSeconds
  switch ($s.step) {
    'wait' {
      # O instalador só começa com o NextApps fechado.
      Show-Progress 0 'Fechando o NextApps'
      if ((Get-Process -Id $d.pid -ErrorAction SilentlyContinue) -and $waited -lt 15) { return }
      try {
        $s.setup = Start-Process -FilePath $d.setup -ArgumentList '--updated', '/S' -PassThru
        $null = $s.setup.Handle
        Set-Step 'install'
      } catch { Open-App }
    }
    'install' {
      if ($s.setup.HasExited) { Open-App; return }
      # O instalador não informa o andamento, mas dá para ver em que etapa está. Nas duas primeiras a barra
      # avança pelo tempo, cada vez mais devagar; na cópia, pelo quanto ele já gravou no disco.
      $written = 0; $removing = $false
      try {
        $written = (Get-CimInstance Win32_Process -Filter "ProcessId=$($s.setup.Id)" -Property WriteTransferCount).WriteTransferCount
        $removing = [bool](Get-CimInstance Win32_Process -Filter "ParentProcessId=$($s.setup.Id) AND Name='old-uninstaller.exe'" -Property ProcessId)
      } catch { }
      # No começo ele grava só alguns arquivos de apoio.
      $phase = if ($written -gt 0.02 * $d.expected) { 'copy' } elseif ($removing -or $s.phase -eq 'remove') { 'remove' } else { 'check' }
      if ($phase -ne $s.phase) { $s.phase = $phase; $s.phaseSince = [DateTime]::Now }
      $part = 1 - [Math]::Exp(-([DateTime]::Now - $s.phaseSince).TotalSeconds / 5)
      switch ($phase) {
        'check' { Show-Progress (30 * $part) 'Preparando a instalação' }
        'remove' { Show-Progress (30 + 30 * $part) "Removendo a versão $($d.from)" }
        'copy' { Show-Progress (60 + [Math]::Min(39, 39 * $written / $d.expected)) "Copiando a versão $($d.version)" }
      }
    }
    'open' {
      $s.app.Refresh()
      if (-not $s.app.HasExited -and $s.app.MainWindowHandle -eq 0 -and $waited -lt 20) { return }
      $s.done = $true; $timer.Stop(); $w.Close()
    }
  }
})
$ui.Bar.Add_MouseLeftButtonDown({ $w.DragMove() })
$ui.Close.Add_Click({ $w.Close() })
$w.Add_Closing({ if (-not $s.done) { $_.Cancel = $true } })
$w.Add_ContentRendered({
  # Se o launcher cansou de esperar, ele já está cuidando da troca sozinho.
  if (Test-Path $d.cancel) { $s.done = $true; $w.Close(); return }
  [IO.File]::WriteAllText($d.ready, 'ok')
  $timer.Start()
})
[void]$w.ShowDialog()
