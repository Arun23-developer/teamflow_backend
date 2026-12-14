pipeline {
  agent any

  // Replace 'NodeJS' with the Node.js installation name configured in Manage Jenkins -> Tools
  tools {
    nodejs 'NodeJS'
  }

  stages {
    stage('Install & Verify') {
      steps {
        script {
          if (isUnix()) {
            sh 'npm ci && npm run typecheck && npm run build && npm run test:unit'
          } else {
            bat 'npm ci && npm run typecheck && npm run build && npm run test:unit'
          }
        }
      }
    }

    stage('Start API Server') {
      steps {
        script {
          if (isUnix()) {
            sh '''
              node dist/server.js > .server.log 2>&1 &
              echo $! > .server.pid
              for i in $(seq 1 30); do
                if curl -sf http://localhost:5000/api/health > /dev/null; then
                  exit 0
                fi
                sleep 1
              done
              cat .server.log || true
              exit 1
            '''
          } else {
            powershell '''
              $proc = Start-Process -FilePath "node" -ArgumentList "dist/server.js" -PassThru -NoNewWindow -RedirectStandardOutput ".server.log" -RedirectStandardError ".server.err.log"
              $proc.Id | Out-File -FilePath ".server.pid" -Encoding ascii
              $ready = $false
              for ($i = 0; $i -lt 30; $i++) {
                try {
                  $res = Invoke-RestMethod -Uri "http://localhost:5000/api/health" -TimeoutSec 2
                  if ($res.message) { $ready = $true; break }
                } catch {}
                Start-Sleep -Seconds 1
              }
              if (-not $ready) {
                if (Test-Path ".server.log") { Get-Content ".server.log" }
                if (Test-Path ".server.err.log") { Get-Content ".server.err.log" }
                throw "Backend failed to become healthy on port 5000"
              }
            '''
          }
        }
      }
    }

    stage('Install Postman CLI') {
      steps {
        script {
          if (isUnix()) {
            sh 'command -v postman >/dev/null 2>&1 || curl -o- "https://dl-cli.pstmn.io/install/linux64.sh" | sh'
          } else {
            powershell '''
              if (-not (Get-Command postman -ErrorAction SilentlyContinue)) {
                [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
                Invoke-Expression ((New-Object System.Net.WebClient).DownloadString('https://dl-cli.pstmn.io/install/win64.ps1'))
              }
            '''
          }
        }
      }
    }

    stage('Postman CLI Login') {
      when {
        expression { return env.POSTMAN_API_KEY?.trim() }
      }
      steps {
        script {
          if (isUnix()) {
            sh 'postman login --with-api-key "$POSTMAN_API_KEY"'
          } else {
            bat 'postman login --with-api-key "%POSTMAN_API_KEY%"'
          }
        }
      }
    }

    stage('Running collection') {
      steps {
        script {
          if (isUnix()) {
            sh 'postman collection run "${WORKSPACE}/docs/TeamFlow API" -e "postman/environments/New Environment.environment.yaml"'
          } else {
            bat 'postman collection run "%WORKSPACE%\\docs\\TeamFlow API" -e "postman\\environments\\New Environment.environment.yaml"'
          }
        }
      }
    }
  }

  post {
    always {
      script {
        if (isUnix()) {
          sh '''
            if [ -f .server.pid ]; then
              kill "$(cat .server.pid)" 2>/dev/null || true
              rm -f .server.pid .server.log
            fi
          '''
        } else {
          powershell '''
            if (Test-Path ".server.pid") {
              $pidVal = (Get-Content ".server.pid" | Out-String).Trim()
              if ($pidVal) {
                Stop-Process -Id $pidVal -Force -ErrorAction SilentlyContinue
              }
              Remove-Item ".server.pid",".server.log",".server.err.log" -Force -ErrorAction SilentlyContinue
            }
          '''
        }
      }
    }
  }
}
