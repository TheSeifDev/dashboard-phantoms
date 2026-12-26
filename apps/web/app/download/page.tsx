const apk = 'https://github.com/TheSeifDev/dashboard-phantoms/releases/download/latest-apk/phantoms-app.apk';
const release = 'https://github.com/TheSeifDev/dashboard-phantoms/releases/tag/latest-apk';

export default function Download() {
  return <main className="product-page"><header className="product-heading"><h1>Install PHANTOMS</h1>
    <p>Choose the installation steps for your device.</p></header>
    <section className="product-panel"><h2>Android</h2>
      <p>Download the official APK from the PHANTOMS GitHub release. Open the file from your browser downloads to install it.</p>
      <p><a href={apk}>Download APK</a> · <a href={release}>View latest release</a></p>
      <p>Your browser handles the download. Installation is completed on your device.</p>
    </section>
    <section className="product-panel"><h2>iPhone and iPad</h2>
      <ol><li>Open the PHANTOMS web app in Safari.</li><li>Tap Share.</li>
        <li>Choose Add to Home Screen and confirm.</li></ol>
    </section>
    <p><a href="/login">Return to sign in</a></p>
  </main>;
}
