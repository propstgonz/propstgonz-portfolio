def attemptRollback() {
  def hasRollback = sh(
    script: "docker image inspect ${env.IMAGE_NAME}:rollback > /dev/null 2>&1",
    returnStatus: true
  ) == 0

  if (hasRollback) {
    sh """
      docker tag ${env.IMAGE_NAME}:rollback ${env.IMAGE_NAME}:latest
      docker compose up -d --no-build --remove-orphans
    """
    echo "Rolled back to the previous working image."
  } else {
    echo 'No previous image to roll back to (looks like the first deploy on this host) — the site may be down, manual intervention needed.'
  }
}

pipeline {
  agent any

  options {
    timeout(time: 25, unit: 'MINUTES')
    disableConcurrentBuilds()
    timestamps()
    buildDiscarder(logRotator(numToKeepStr: '20'))
  }

  environment {
    IMAGE_NAME = 'propstgonz-web'
    ENV_SOURCE = '/var/jenkins_home/envs/propstgonz-portfolio/.env'
  }

  stages {

    stage('Checkout') {
      steps {
        sh 'git config --global --add safe.directory ${WORKSPACE}'
        checkout scm
        script {
          env.GIT_SHA = sh(script: 'git rev-parse --short HEAD', returnStdout: true).trim()
        }
        echo "Building commit: ${env.GIT_SHA}"
      }
    }

    stage('Preflight') {
      steps {
        sh '''
          docker info > /dev/null || (echo "Docker daemon unreachable from this agent." && exit 1)
          if [ -f "$ENV_SOURCE" ]; then cp "$ENV_SOURCE" .env; else echo "WARN: $ENV_SOURCE not found, falling back to the workspace .env if there is one."; fi
          test -f .env || (echo ".env not found: put it at $ENV_SOURCE on the Jenkins host (outside the workspace, so it survives wipes)." && exit 1)
          docker compose config -q
        '''
      }
    }

    stage('Snapshot previous image') {
      steps {
        script {
          def hasPrevious = sh(
            script: "docker image inspect ${env.IMAGE_NAME}:latest > /dev/null 2>&1",
            returnStatus: true
          ) == 0

          if (hasPrevious) {
            sh "docker tag ${env.IMAGE_NAME}:latest ${env.IMAGE_NAME}:rollback"
            echo "Snapshotted current ${env.IMAGE_NAME}:latest as :rollback before building."
          } else {
            echo "No existing ${env.IMAGE_NAME}:latest image found — nothing to snapshot (first deploy on this host?)."
          }
        }
      }
    }

    stage('Build') {
      steps {
        retry(2) {
          timeout(time: 10, unit: 'MINUTES') {
            sh 'docker compose build --no-cache --pull'
          }
        }
      }
    }

    stage('Deploy') {
      steps {
        script {
          try {
            sh 'docker compose up -d --remove-orphans'
          } catch (err) {
            echo "docker compose up failed outright: ${err}"
            sh 'docker compose logs --tail=150 propstgonz-web || true'
            attemptRollback()
            error("Deploy command failed for ${env.GIT_SHA} — rolled back if a previous image was available.")
          }
        }
      }
    }

    stage('Health check') {
      steps {
        script {
          def healthy = false

          for (int i = 1; i <= 6; i++) {
            def running = sh(
              script: "docker inspect -f '{{.State.Running}}' propstgonz-web 2>/dev/null || echo false",
              returnStdout: true
            ).trim() == 'true'

            if (!running) {
              echo "Attempt ${i}/6: container propstgonz-web is not running."
              break
            }

            if (sh(script: "docker exec propstgonz-web wget -q -O /dev/null -T 5 http://127.0.0.1:4321/", returnStatus: true) == 0) {
              healthy = true
              echo "Health check passed on attempt ${i}."
              break
            }

            echo "Attempt ${i}/6: no HTTP 200 yet — retrying in 5s..."
            sleep(time: 5, unit: 'SECONDS')
          }

          if (!healthy) {
            echo 'The site does not answer 200 — attempting automatic rollback.'
            sh 'docker compose logs --tail=150 propstgonz-web || true'
            attemptRollback()
            error("Deploy of ${env.GIT_SHA} never answered HTTP 200 — see logs above.")
          }
        }
      }
    }
  }

  post {
    always {
      sh 'docker image prune -f --filter "dangling=true" || true'
    }
    success {
      echo "Frontend deployed — commit ${env.GIT_SHA}."
    }
    failure {
      echo 'Build failed, or the deploy did not come up and was rolled back — see the failed stage above for details.'
    }
  }
}
