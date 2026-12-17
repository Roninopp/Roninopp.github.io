import './styles.css';
import { GameApp } from './core/GameApp';

function bootstrap(): void {
  const canvas = document.getElementById('render-canvas');
  if (!(canvas instanceof HTMLCanvasElement)) {
    throw new Error('Fatal: #render-canvas element not found in index.html');
  }

  const app = new GameApp(canvas);
  void app.start();

  window.addEventListener('beforeunload', () => {
    app.dispose();
  });
}

bootstrap();
