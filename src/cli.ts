#!/usr/bin/env tsx

import { Command } from 'commander';
import chalk from 'chalk';
import { FHIRTrainingProcessor } from './process-fhir.js';
import { readdir, stat } from 'fs/promises';
import { join } from 'path';
import ora from 'ora';

const program = new Command();

program
  .name('medical-finetuning')
  .description('Local medical AI fine-tuning with FHIR data')
  .version('1.0.0');

// Process FHIR data command
program
  .command('process-fhir')
  .description('Convert FHIR bundles to training data')
  .option('-i, --input <path>', 'Input directory containing FHIR bundles', './data/fhir')
  .option('-o, --output <path>', 'Output training data file', './data/medical_training.jsonl')
  .option('--samples <number>', 'Maximum number of samples to process', '1000')
  .action(async (options) => {
    console.log(chalk.bold.blue('🔄 FHIR Data Processing'));
    console.log(chalk.blue('=' .repeat(40)));

    const processor = new FHIRTrainingProcessor();
    const spinner = ora('📁 Scanning FHIR files...').start();

    try {
      // Find all FHIR bundle files
      const files = await findFHIRFiles(options.input);
      spinner.succeed(`Found ${files.length} FHIR bundle files`);

      if (files.length === 0) {
        console.log(chalk.yellow('⚠️  No FHIR files found. Creating sample data...'));
        await createSampleFHIRData(options.input);
        const sampleFiles = await findFHIRFiles(options.input);
        files.push(...sampleFiles);
      }

      let totalExamples = 0;

      for (const file of files) {
        console.log(chalk.gray(`Processing: ${file}`));
        const examples = await processor.processFHIRBundle(file);
        totalExamples = examples.length;
      }

      await processor.saveTrainingData(options.output);
      console.log(chalk.green(`🎉 Processing complete! Generated ${totalExamples} training examples`));

    } catch (error) {
      spinner.fail('Failed to process FHIR data');
      console.error(chalk.red(error));
      process.exit(1);
    }
  });

// Helper functions
async function findFHIRFiles(directory: string): Promise<string[]> {
  try {
    const files = await readdir(directory);
    const fhirFiles = [];

    for (const file of files) {
      const filePath = join(directory, file);
      const fileStat = await stat(filePath);

      if (fileStat.isFile() && file.endsWith('.json')) {
        fhirFiles.push(filePath);
      }
    }

    return fhirFiles;
  } catch (error) {
    return [];
  }
}

async function createSampleFHIRData(directory: string) {
  const { mkdir, writeFile } = await import('fs/promises');

  try {
    await mkdir(directory, { recursive: true });
  } catch {}

  // Create sample FHIR bundle
  const sampleBundle = {
    resourceType: "Bundle",
    id: "sample-patient-bundle",
    type: "collection",
    entry: [
      {
        resource: {
          resourceType: "Patient",
          id: "patient-001",
          birthDate: "1975-06-15",
          gender: "male",
          name: [{ given: ["John"], family: "Doe" }]
        }
      },
      {
        resource: {
          resourceType: "Condition",
          id: "condition-001",
          code: {
            coding: [{
              system: "http://snomed.info/sct",
              code: "38341003",
              display: "Hypertension"
            }]
          },
          clinicalStatus: {
            coding: [{ code: "active" }]
          },
          subject: { reference: "Patient/patient-001" }
        }
      },
      {
        resource: {
          resourceType: "Observation",
          id: "observation-001",
          code: {
            coding: [{
              code: "85354-9",
              display: "Blood pressure"
            }]
          },
          valueQuantity: {
            value: 140,
            unit: "mmHg"
          },
          effectiveDateTime: "2024-01-15",
          subject: { reference: "Patient/patient-001" }
        }
      },
      {
        resource: {
          resourceType: "MedicationStatement",
          id: "medication-001",
          medicationCodeableConcept: {
            coding: [{
              display: "Lisinopril 10mg"
            }]
          },
          status: "active",
          subject: { reference: "Patient/patient-001" },
          dosage: [{ text: "Once daily" }]
        }
      }
    ]
  };

  await writeFile(
    join(directory, 'sample-patient.json'),
    JSON.stringify(sampleBundle, null, 2)
  );

  console.log(chalk.green('✅ Created sample FHIR data'));
}
// Start the CLI
program.parse();
