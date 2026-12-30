// Camera + MediaPipe HandLandmarker. Publishes landmark frames; draws nothing.

// Newest release without the usage logging that 1.x sends to Google.
const TASKS_VERSION = '0.10.35';
const TASKS_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VERSION}`;
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

async function createLandmarker(cpuOnly) {
  // Dynamic import, so that a CDN failure can be caught and shown on the page.
  const { FilesetResolver, HandLandmarker } = await import(`${TASKS_URL}/vision_bundle.mjs`);
  const fileset = await FilesetResolver.forVisionTasks(`${TASKS_URL}/wasm`);
  const create = (delegate) =>
    HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: 'VIDEO',
      numHands: 2,
    });
  if (!cpuOnly) {
    try {
      return await create('GPU');
    } catch (error) {
      console.warn('GPU delegate failed, falling back to CPU', error);
    }
  }
  return create('CPU');
}

function cameraErrorMessage(error) {
  switch (error.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera permission was denied. Allow camera access for this site in your browser settings, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera was found. Connect a camera and try again.';
    case 'NotReadableError':
      return 'The camera could not be opened. Close other apps that are using it and try again.';
    default:
      return `Could not start the camera: ${error.message}`;
  }
}

export function createTracker(video, { onStatus, onError }) {
  const subscribers = new Set();
  let landmarkerPromise = null;
  let landmarker = null;
  let cpuOnly = false; // set after a detection failure, which the GPU delegate may have caused
  let stream = null;
  let running = false;
  let session = 0; // bumped by stop(), so that a pending start() gives up
  let rafId = 0;
  let lastVideoTime = -1;
  // Never reset: the landmarker outlives stop/start and needs increasing timestamps.
  let lastTimestamp = 0;

  function loop() {
    rafId = requestAnimationFrame(loop);
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    if (video.currentTime === lastVideoTime) return;
    lastVideoTime = video.currentTime;
    lastTimestamp = Math.max(performance.now(), lastTimestamp + 1);

    let result;
    try {
      result = landmarker.detectForVideo(video, lastTimestamp);
    } catch (error) {
      console.error(error);
      stop();
      discardLandmarker();
      onError(`Hand tracking failed: ${error.message}. Press Start camera to try again.`);
      return;
    }

    // Detection runs on the raw, unmirrored camera image, for which this MediaPipe
    // version labels the person's actual hand. Only the display is mirrored, so the
    // label is passed through without swapping.
    const hands = result.landmarks.map((landmarks, i) => ({
      handedness: result.handedness[i][0].categoryName,
      landmarks,
      worldLandmarks: result.worldLandmarks[i],
    }));
    const frame = { timestamp: lastTimestamp, aspect: video.videoWidth / video.videoHeight, hands };
    subscribers.forEach((callback) => callback(frame));
  }

  // A landmarker that threw is not reused: the next start() creates a CPU one.
  function discardLandmarker() {
    try {
      landmarker.close();
    } catch (error) {
      console.warn('Could not close the failed landmarker', error);
    }
    landmarker = null;
    landmarkerPromise = null;
    cpuOnly = true;
  }

  function onVisibilityChange() {
    cancelAnimationFrame(rafId);
    if (!running || document.hidden) return;
    // Mobile browsers pause the video in the background. A rejection here is harmless:
    // the loop just receives no new frames.
    video.play().catch(() => {});
    rafId = requestAnimationFrame(loop);
  }

  async function start() {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        'The camera is only available on a secure page. Open this site over https:// or at http://localhost.',
      );
    }
    stop(); // tear down any previous run, so that there is only one camera stream and loop
    const current = session;

    onStatus('Waiting for camera permission…');
    let newStream;
    try {
      newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch (error) {
      if (current !== session) return false;
      throw new Error(cameraErrorMessage(error));
    }
    if (current !== session) {
      newStream.getTracks().forEach((track) => track.stop());
      return false;
    }
    stream = newStream;
    stream.getVideoTracks()[0].addEventListener('ended', () => {
      if (stream !== newStream) return;
      stop();
      onError('The camera was disconnected or its access was revoked.');
    });

    try {
      video.srcObject = stream;
      await video.play();
      if (current !== session) return false;

      onStatus('Loading model…');
      landmarkerPromise ??= createLandmarker(cpuOnly);
      try {
        landmarker = await landmarkerPromise;
      } catch (error) {
        console.error(error);
        landmarkerPromise = null;
        throw new Error(
          'The hand tracking model failed to load. Check your internet connection, reload the page and try again.',
        );
      }
    } catch (error) {
      // stop() during loading already cleaned up; its interruption is not an error.
      if (current !== session) return false;
      stop();
      throw error;
    }
    if (current !== session) return false;

    running = true;
    lastVideoTime = -1;
    document.addEventListener('visibilitychange', onVisibilityChange);
    // Not a direct call: a failure in the first detection must come after start() has resolved.
    if (!document.hidden) rafId = requestAnimationFrame(loop);
    return true;
  }

  function stop() {
    session++;
    running = false;
    cancelAnimationFrame(rafId);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    video.srcObject = null;
  }

  function onFrame(callback) {
    subscribers.add(callback);
    return () => subscribers.delete(callback);
  }

  return { start, stop, onFrame };
}
