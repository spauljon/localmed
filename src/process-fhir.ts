import { readFile, writeFile } from 'fs/promises';
import chalk from 'chalk';

// Training Data Types
interface TrainingExample {
  instruction: string;
  input: string;
  output: string;
  metadata?: {
    task_type: 'summarization' | 'diagnosis' | 'medication_review';
    patient_id: string;
    difficulty: 'easy' | 'medium' | 'hard';
  };
}

interface ProcessedPatientData {
  demographics: {
    age?: number | undefined;
    gender?: string | undefined;
    name?: string | undefined;
    id: string;
  };
  conditions: Array<{
    code: string;
    display: string;
    status: string;
    system?: string | undefined;
  }>;
  observations: Array<{
    code: string;
    display: string;
    value: string;
    date?: string | undefined;
  }>;
  medications: Array<{
    medication: string;
    status: string;
    dosage?: string;
  }>;
}

export class FHIRTrainingProcessor {
  private readonly trainingData: TrainingExample[] = [];

  async processFHIRBundle(bundlePath: string): Promise<TrainingExample[]> {
    try {
      console.log(chalk.blue(`📁 Processing FHIR bundle: ${bundlePath}`));

      const bundleContent = await readFile(bundlePath, 'utf-8');
      const bundle = JSON.parse(bundleContent);

      if (!bundle.entry || !Array.isArray(bundle.entry)) {
        throw new Error('Invalid FHIR bundle structure');
      }

      const patientData = this.extractPatientData(bundle);
      this.generateTrainingExamples(patientData);

      console.log(
        chalk.green(
          `✅ Generated ${this.trainingData.length} training examples`
        )
      );
      return this.trainingData;
    } catch (error) {
      console.error(chalk.red(`❌ Error processing FHIR bundle: ${error}`));
      throw error;
    }
  }

  private extractPatientData(bundle: any): ProcessedPatientData {
    const patientData: ProcessedPatientData = {
      demographics: { id: '' },
      conditions: [],
      observations: [],
      medications: [],
    };

    console.log(`Processing bundle with ${bundle.entry?.length || 0} entries`);

    for (const entry of bundle.entry || []) {
      const resource = entry.resource;
      if (!resource) continue;

      const resourceType = resource.resourceType;

      try {
        switch (resourceType) {
          case 'Patient':
            this.processPatient(patientData, resource);
            break;

          case 'Condition':
            this.processCondition(resource, patientData);
            break;

          case 'Observation':
            this.processObservation(resource, patientData);
            break;

          case 'MedicationStatement':
          case 'MedicationRequest': {
            this.processMedication(resource, patientData);
            break;
          }
        }
      } catch (error) {
        if (error instanceof Error) {
          console.log(`    ⚠️ Error processing ${resourceType}: ${error.message}`);
        } else {
          console.error('Unexpected error:', error);
        }
      }
    }

    console.log(
      `  Extracted: ${patientData.conditions.length} conditions, ${patientData.observations.length} observations, ${patientData.medications.length} medications`
    );

    return patientData;
  }

  private processPatient(patientData: ProcessedPatientData, resource: any) {
    patientData.demographics = {
      id: resource.id || 'unknown',
      age: resource.birthDate
        ? this.calculateAge(resource.birthDate)
        : undefined,
      gender: resource.gender,
      name: resource.name?.[0]
        ? `${resource.name[0].given?.join(' ')} ${resource.name[0].family}`.trim()
        : undefined,
    };
  }

  private processMedication(resource: any, patientData: ProcessedPatientData) {
    let medication = 'Unknown medication';
    if (resource.medicationCodeableConcept?.coding?.[0]) {
      medication = resource.medicationCodeableConcept.coding[0].display;
    } else if (resource.medicationReference?.display) {
      medication = resource.medicationReference.display;
    }

    patientData.medications.push({
      medication,
      status: resource.status || 'unknown',
      dosage: resource.dosage?.[0]?.text || 'As directed',
    });
  }

  private processObservation(resource: any, patientData: ProcessedPatientData) {
    if (resource.code?.coding?.[0]) {
      let value = 'Not recorded';
      if (resource.valueQuantity) {
        value = `${resource.valueQuantity.value} ${resource.valueQuantity.unit}`;
      } else if (resource.valueString) {
        value = resource.valueString;
      } else if (resource.valueCodeableConcept?.coding?.[0]) {
        value = resource.valueCodeableConcept.coding[0].display;
      }

      patientData.observations.push({
        code: resource.code.coding[0].code,
        display: resource.code.coding[0].display,
        value,
        date: resource.effectiveDateTime || resource.effectiveInstant,
      });
    }
  }

  private processCondition(resource: any, patientData: ProcessedPatientData) {
    if (resource.code?.coding?.[0]) {
      patientData.conditions.push({
        code: resource.code.coding[0].code || 'unknown',
        display: resource.code.coding[0].display || 'Unknown condition',
        status: resource.clinicalStatus?.coding?.[0]?.code || 'unknown',
        system: resource.code.coding[0].system,
      });
    }
  }

  private generateTrainingExamples(patientData: ProcessedPatientData) {
    // Clinical Summarization Examples
    this.createSummarizationExamples(patientData);

    // Diagnostic Reasoning Examples
    this.createDiagnosisExamples(patientData);

    // Medication Review Examples
    this.createMedicationExamples(patientData);

    // FHIR-specific Examples
    this.createFHIRMappingExamples(patientData);
  }

  private createSummarizationExamples(data: ProcessedPatientData) {
    const narrative = this.buildClinicalNarrative(data);
    const summary = this.buildStructuredSummary(data);

    this.trainingData.push({
      instruction:
        'Summarize the following clinical information into a structured format suitable for clinical handoff:',
      input: narrative,
      output: summary,
      metadata: {
        task_type: 'summarization',
        patient_id: data.demographics.id,
        difficulty: 'medium',
      },
    });
  }

  private createDiagnosisExamples(data: ProcessedPatientData) {
    if (data.conditions.length === 0) return;

    const symptoms = data.observations
      .filter((obs) => this.isSymptom(obs.display))
      .slice(0, 3);

    if (symptoms.length > 0) {
      const primaryDx = data.conditions[0];

      this.trainingData.push({
        instruction:
          'Based on the clinical presentation, analyze the most likely diagnosis and provide clinical reasoning:',
        input: `Patient presents with: ${symptoms.map((s) => s.display).join(', ')}. Additional clinical findings: ${data.observations
          .slice(0, 2)
          .map((o) => `${o.display}: ${o.value}`)
          .join(', ')}`,
        output: `Primary Diagnosis: ${primaryDx.display}\n\nClinical Reasoning: The constellation of symptoms including ${symptoms[0].display} combined with clinical findings is most consistent with ${primaryDx.display}. This diagnosis is supported by the clinical presentation and would explain the observed symptoms.`,
        metadata: {
          task_type: 'diagnosis',
          patient_id: data.demographics.id,
          difficulty: 'hard',
        },
      });
    }
  }

  private createMedicationExamples(data: ProcessedPatientData) {
    if (data.medications.length === 0) return;

    const activeMeds = data.medications.filter(
      (med) => med.status === 'active'
    );

    this.trainingData.push({
      instruction:
        'Review the medication list and provide clinical recommendations for optimization:',
      input: [
        `Current medications: `,
        activeMeds.map((med) => `${med.medication} (${med.dosage})`).join(', '),
        `. Patient conditions: `,
        data.conditions.map((c) => c.display).join(', '),
      ].join(''),
      output: [
        `Medication Review:\n• Total medications: ${activeMeds.length}\n• Primary therapeutic classes represented\n• Recommendations: Monitor for drug interactions, ensure appropriate dosing for patient factors, consider deprescribing opportunities if clinically appropriate\n• Follow-up: Schedule medication reconciliation at next visit`,
      ].join(''),
      metadata: {
        task_type: 'medication_review',
        patient_id: data.demographics.id,
        difficulty: 'medium',
      },
    });
  }

  private createFHIRMappingExamples(data: ProcessedPatientData) {
    // Create examples for converting natural language to FHIR structure
    if (data.conditions.length > 0) {
      const condition = data.conditions[0];

      this.trainingData.push({
        instruction:
          'Convert the following clinical statement into proper FHIR Condition resource structure:',
        input: `Patient has ${condition.display} with status ${condition.status}`,
        output: JSON.stringify(
          {
            resourceType: 'Condition',
            clinicalStatus: {
              coding: [
                {
                  system:
                    'http://terminology.hl7.org/CodeSystem/condition-clinical',
                  code: condition.status,
                },
              ],
            },
            code: {
              coding: [
                {
                  system: condition.system || 'http://snomed.info/sct',
                  code: condition.code,
                  display: condition.display,
                },
              ],
            },
            subject: { reference: `Patient/${data.demographics.id}` },
          },
          null,
          2
        ),
        metadata: {
          task_type: 'summarization',
          patient_id: data.demographics.id,
          difficulty: 'easy',
        },
      });
    }
  }

  private buildClinicalNarrative(data: ProcessedPatientData): string {
    let age = `${data.demographics.age}-year-old`;
    let narrative = `${data.demographics.age ? age : 'Adult'} ${data.demographics.gender || 'patient'}`;

    if (data.conditions.length > 0) {
      const activeConditions = data.conditions.filter(
        (c) => c.status === 'active'
      );
      if (activeConditions.length > 0) {
        narrative += ` with known history of ${activeConditions
          .slice(0, 3)
          .map((c) => c.display)
          .join(', ')}`;
      }
    }

    if (data.observations.length > 0) {
      narrative += `. Recent clinical findings include ${data.observations
        .slice(0, 3)
        .map((o) => `${o.display}: ${o.value}`)
        .join(', ')}`;
    }

    if (data.medications.length > 0) {
      const activeMeds = data.medications.filter((m) => m.status === 'active');
      if (activeMeds.length > 0) {
        narrative += `. Current medications include ${activeMeds
          .slice(0, 3)
          .map((m) => m.medication)
          .join(', ')}`;
      }
    }

    return narrative + '.';
  }

  private buildStructuredSummary(data: ProcessedPatientData): string {
    let summary = `CLINICAL SUMMARY\n`;
    summary += `Patient: ${data.demographics.age || 'Unknown age'} ${data.demographics.gender || 'patient'}\n`;

    if (data.conditions.length > 0) {
      summary += `Active Problems: ${data.conditions
        .slice(0, 5)
        .map((c) => c.display)
        .join(', ')}\n`;
    }

    if (data.medications.length > 0) {
      const activeMeds = data.medications.filter((m) => m.status === 'active');
      summary += `Medications: ${activeMeds
        .slice(0, 5)
        .map((m) => m.medication)
        .join(', ')}\n`;
    }

    if (data.observations.length > 0) {
      summary += `Recent Findings: ${data.observations
        .slice(0, 5)
        .map((o) => `${o.display}: ${o.value}`)
        .join(', ')}\n`;
    }

    summary += `\nPlan: Continue current management, monitor response, follow-up as scheduled.`;

    return summary;
  }

  private isSymptom(display: string): boolean {
    const symptomKeywords = [
      'pain',
      'fever',
      'nausea',
      'fatigue',
      'headache',
      'cough',
      'shortness',
      'chest pain',
    ];
    return symptomKeywords.some((keyword) =>
      display.toLowerCase().includes(keyword)
    );
  }

  private calculateAge(birthDate: string): number {
    const birth = new Date(birthDate);
    const now = new Date();
    let age = now.getFullYear() - birth.getFullYear();
    const monthDiff = now.getMonth() - birth.getMonth();

    if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < birth.getDate())) {
      age--;
    }

    return age;
  }

  async saveTrainingData(outputPath: string) {
    const jsonlData = this.trainingData
      .map((example) => JSON.stringify(example))
      .join('\n');

    await writeFile(outputPath, jsonlData, 'utf-8');
    console.log(chalk.green(`💾 Training data saved to ${outputPath}`));
    console.log(chalk.blue(`📊 Total examples: ${this.trainingData.length}`));

    // Save metadata summary
    const taskCounts = this.trainingData.reduce(
      (acc, example) => {
        const taskType = example.metadata?.task_type || 'unknown';
        acc[taskType] = (acc[taskType] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    );

    console.log(chalk.yellow('📈 Task distribution:'));
    Object.entries(taskCounts).forEach(([task, count]) => {
      console.log(chalk.yellow(`  ${task}: ${count} examples`));
    });
  }
}
