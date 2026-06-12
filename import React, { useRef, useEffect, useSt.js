import React, { useRef, useEffect, useState } from 'react';

// Helper hook to load scripts dynamically
const useScript = (url) => {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.crossOrigin = "anonymous";
    script.onload = () => setLoaded(true);
    document.body.appendChild(script);
    return () => {
      document.body.removeChild(script);
    };
  }, [url]);
  return loaded;
};

function App() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const [gameStatus, setGameStatus] = useState('WAITING'); // WAITING, PLAYING, GAME_OVER
  const [score, setScore] = useState(0);
  const [feedback, setFeedback] = useState("Loading Vision Engine...");
  const [useSimulation, setUseSimulation] = useState(false);
  const [simSquat, setSimSquat] = useState(0);

  // Load MediaPipe scripts via CDN
  const poseScriptLoaded = useScript("https://cdn.jsdelivr.net/npm/@mediapipe/pose/pose.js");
  const cameraScriptLoaded = useScript("https://cdn.jsdelivr.net/npm/@mediapipe/camera_utils/camera_utils.js");
  const drawingScriptLoaded = useScript("https://cdn.jsdelivr.net/npm/@mediapipe/drawing_utils/drawing_utils.js");

  // Game State Refs
  const playerY = useRef(300);
  const playerVelocity = useRef(0);
  const obstacles = useRef([]);
  const gameSpeed = useRef(5);
  const squatDepth = useRef(0); // 0 = Standing, 1 = Full Squat

  // --- 1. THE MATH: ANGLE CALCULATION ---
  const calculateAngle = (a, b, c) => {
    const radians = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x);
    let angle = Math.abs(radians * 180.0 / Math.PI);
    if (angle > 180.0) angle = 360 - angle;
    return angle;
  };

  // --- 2. MEDIAPIPE SETUP ---
  useEffect(() => {
    if (!poseScriptLoaded || !cameraScriptLoaded || !drawingScriptLoaded) return;

    // Access globals injected by scripts
    const Pose = window.Pose;
    const Camera = window.Camera;
    const drawConnectors = window.drawConnectors;
    const drawLandmarks = window.drawLandmarks;
    const POSE_CONNECTIONS = window.POSE_CONNECTIONS;

    const pose = new Pose({locateFile: (file) => {
      return `https://cdn.jsdelivr.net/npm/@mediapipe/pose/${file}`;
    }});

    pose.setOptions({
      modelComplexity: 1,
      smoothLandmarks: true,
      minDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5
    });

    pose.onResults((results) => {
      if (!canvasRef.current) return;
      
      // If using simulation slider, ignore camera squat depth
      if (useSimulation) {
        squatDepth.current = simSquat;
      }

      const canvasCtx = canvasRef.current.getContext('2d');
      const width = canvasRef.current.width;
      const height = canvasRef.current.height;

      canvasCtx.save();
      canvasCtx.clearRect(0, 0, width, height);
      
      // Draw Video Feed
      if (!useSimulation) {
        canvasCtx.globalAlpha = 0.5; 
        canvasCtx.drawImage(results.image, 0, 0, width, height);
        canvasCtx.globalAlpha = 1.0;
      } else {
        // Draw simulation background
        canvasCtx.fillStyle = "#1e293b";
        canvasCtx.fillRect(0, 0, width, height);
        canvasCtx.fillStyle = "#ffffff";
        canvasCtx.font = "20px monospace";
        canvasCtx.fillText("SIMULATION MODE ACTIVE", 20, 40);
        canvasCtx.font = "14px monospace";
        canvasCtx.fillText("Use slider below to control character", 20, 65);
      }

      if (results.poseLandmarks && !useSimulation) {
        drawConnectors(canvasCtx, results.poseLandmarks, POSE_CONNECTIONS, {color: '#00FF00', lineWidth: 4});
        drawLandmarks(canvasCtx, results.poseLandmarks, {color: '#FF0000', lineWidth: 2});

        // --- CORE LOGIC: DETECT SQUAT ---
        const leftHip = results.poseLandmarks[23];
        const leftKnee = results.poseLandmarks[25];
        const leftAnkle = results.poseLandmarks[27];

        if (leftHip.visibility > 0.5 && leftKnee.visibility > 0.5 && leftAnkle.visibility > 0.5) {
          const kneeAngle = calculateAngle(leftHip, leftKnee, leftAnkle);
          
          // Normal Stand ~ 170-180, Deep Squat ~ 70-90
          let normalizedSquat = 0;
          if (kneeAngle < 100) normalizedSquat = 1; 
          else if (kneeAngle > 160) normalizedSquat = 0; 
          else normalizedSquat = (160 - kneeAngle) / 60;
          
          squatDepth.current = normalizedSquat;
        }
      }

      // Feedback Text Logic
      const currentDepth = squatDepth.current;
      if (currentDepth > 0.8) setFeedback("Great Depth! 🚀");
      else if (currentDepth > 0.3) setFeedback("Go Lower! 📉");
      else setFeedback("Squat to Fly! 🦅");

      canvasCtx.restore();
    });

    let camera = null;

    // Only initialize camera if NOT in simulation mode
    if (!useSimulation && videoRef.current) {
      setFeedback("Requesting Camera...");
      camera = new Camera(videoRef.current, {
        onFrame: async () => {
          await pose.send({image: videoRef.current});
        },
        width: 640,
        height: 480
      });

      camera.start()
        .then(() => {
          setFeedback("Camera Active! Step Back.");
        })
        .catch(err => {
          console.error("Camera error:", err);
          setFeedback("Camera Denied. Switched to Simulation.");
          setUseSimulation(true); // Auto-switch to simulation on error
        });
    } else if (useSimulation) {
      // In simulation mode, we manually trigger the "onResults" with dummy data
      // to keep the game loop rendering the canvas background
      const loop = setInterval(() => {
        pose.onResults({ image: null, poseLandmarks: null }); // Trigger render
      }, 100);
      setFeedback("Simulation Mode Active");
      return () => clearInterval(loop);
    }

    // Cleanup function
    return () => {
        // No specific cleanup needed for MediaPipe camera instance 
        // as it binds to the DOM element which is stable
    }

  }, [poseScriptLoaded, cameraScriptLoaded, drawingScriptLoaded, useSimulation]); // Removed simSquat to prevent camera restart loop

  // --- 3. THE GAME LOOP ---
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    let animationFrameId;

    const renderGame = () => {
      if (gameStatus === 'PLAYING') {
        const liftForce = squatDepth.current * 1.5; 
        const gravity = 0.5;
        
        playerVelocity.current -= liftForce;
        playerVelocity.current += gravity;
        playerY.current += playerVelocity.current;

        if (playerY.current > 450) { playerY.current = 450; playerVelocity.current = 0; }
        if (playerY.current < 0) { playerY.current = 0; playerVelocity.current = 0; }

        if (Math.random() < 0.02) {
          obstacles.current.push({ x: 640, y: Math.random() * 300 + 100, width: 50, height: 200 });
        }

        obstacles.current.forEach((obs, index) => {
          obs.x -= gameSpeed.current;
          
          if (
            30 < obs.x + obs.width &&
            70 > obs.x &&
            playerY.current < obs.y + obs.height &&
            playerY.current + 40 > obs.y
          ) {
             // Collision Logic (Optional: setGameStatus('GAME_OVER'))
          }

          if (obs.x + obs.width < 0) {
            obstacles.current.splice(index, 1);
            setScore(s => s + 1);
          }
        });
      }

      // Draw Game Elements
      // Only draw if canvas context is ready (it is handled in pose.onResults mostly, 
      // but game elements are drawn on top)
      if (canvasRef.current) {
          const ctx = canvasRef.current.getContext('2d');
          ctx.fillStyle = '#FFD700';
          ctx.fillRect(50, playerY.current, 40, 40);

          ctx.fillStyle = '#FF4500';
          obstacles.current.forEach(obs => {
            ctx.fillRect(obs.x, obs.y, obs.width, obs.height);
          });
      }

      animationFrameId = requestAnimationFrame(renderGame);
    };

    renderGame();
    return () => cancelAnimationFrame(animationFrameId);
  }, [gameStatus]);

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-slate-900 text-white font-sans">
      <h1 className="text-4xl font-bold mb-4 text-cyan-400">Physio-Gamer 🏋️‍♂️</h1>
      
      <div className="relative border-4 border-cyan-500 rounded-lg overflow-hidden shadow-2xl bg-black">
        <video
          ref={videoRef}
          className="absolute opacity-0 pointer-events-none" 
          width="640"
          height="480"
          playsInline
          // Removed autoPlay to prevent permission errors before user interaction, 
          // though Camera util handles it.
        />
        
        <canvas
          ref={canvasRef}
          width="640"
          height="480"
          className="bg-gray-900"
        />

        <div className="absolute top-4 left-4 bg-black/50 p-2 rounded text-xl font-mono">
          Score: {score}
        </div>
        
        <div className="absolute bottom-4 w-full text-center pointer-events-none">
          <span className="bg-blue-600/80 px-4 py-2 rounded-full text-xl font-bold animate-pulse shadow-lg">
            {feedback}
          </span>
        </div>

        {gameStatus === 'WAITING' && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/70 z-10 backdrop-blur-sm">
            <button 
              onClick={() => setGameStatus('PLAYING')}
              className="px-8 py-4 bg-green-500 hover:bg-green-600 text-white text-2xl font-bold rounded shadow-lg transform hover:scale-105 transition"
            >
              START GAME
            </button>
          </div>
        )}
      </div>

      {/* Controls for Testing/Simulation */}
      <div className="mt-6 p-4 bg-slate-800 rounded-lg w-[640px] flex flex-col gap-3">
        <div className="flex justify-between items-center">
          <label className="flex items-center gap-2 cursor-pointer">
            <input 
              type="checkbox" 
              checked={useSimulation}
              onChange={(e) => setUseSimulation(e.target.checked)}
              className="w-5 h-5 accent-cyan-500"
            />
            <span className="text-cyan-300 font-bold">Use Simulation Slider</span>
          </label>
          <p className="text-xs text-gray-400">
             {useSimulation ? "Simulation Active (Camera Disabled)" : "Camera Active (If permitted)"}
          </p>
        </div>

        {useSimulation && (
          <div className="flex flex-col gap-2">
            <div className="flex justify-between text-sm text-gray-300">
              <span>Standing (0%)</span>
              <span>Full Squat (100%)</span>
            </div>
            <input 
              type="range" 
              min="0" 
              max="1" 
              step="0.01" 
              value={simSquat}
              onChange={(e) => {
                setSimSquat(parseFloat(e.target.value));
                squatDepth.current = parseFloat(e.target.value); 
              }}
              className="w-full h-2 bg-slate-600 rounded-lg appearance-none cursor-pointer accent-yellow-400"
            />
          </div>
        )}
      </div>
      
      <p className="mt-4 text-gray-400 text-sm max-w-lg text-center">
        Instructions: Allow camera access. Stand back so your full body is visible. 
        <span className="text-cyan-400 font-bold"> Squat Deep</span> to fly up! 
        <span className="text-yellow-400 font-bold"> Stand Up</span> to fall down.
      </p>
    </div>
  );
}

export default App;